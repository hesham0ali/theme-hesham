import BasePage from '../base-page';

const YOUTUBE_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

let sharedMediaObserver = null;
let sharedMediaObserverTargets = 0;
const sharedMediaTargetState = new WeakMap();

function unobserveMediaTarget(target) {
  if (!target || !sharedMediaTargetState.has(target)) {
    return;
  }

  sharedMediaObserver?.unobserve(target);
  sharedMediaTargetState.delete(target);
  sharedMediaObserverTargets = Math.max(0, sharedMediaObserverTargets - 1);

  if (!sharedMediaObserverTargets && sharedMediaObserver) {
    sharedMediaObserver.disconnect();
    sharedMediaObserver = null;
  }
}

function observeMediaTarget(card, target, generation) {
  if (!target) {
    return;
  }

  if (!('IntersectionObserver' in window)) {
    card.hydrateAround(0, generation);
    return;
  }

  if (!sharedMediaObserver) {
    sharedMediaObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) {
          return;
        }

        const state = sharedMediaTargetState.get(entry.target);
        unobserveMediaTarget(entry.target);

        if (state?.card?.isConnected) {
          state.card.hydrateAround(0, state.generation);
        }
      });
    }, { rootMargin: '200px 0px' });
  }

  sharedMediaTargetState.set(target, { card, generation });
  sharedMediaObserverTargets += 1;
  sharedMediaObserver.observe(target);
}

function getVideoUrlCandidates(videoUrl) {
  if (typeof videoUrl === 'string') {
    return [videoUrl];
  }

  if (Array.isArray(videoUrl)) {
    return videoUrl.filter((url) => typeof url === 'string');
  }

  return [];
}

function extractYouTubeId(videoUrl) {
  if (typeof videoUrl !== 'string' || !videoUrl.trim()) {
    return null;
  }

  let normalizedUrl = videoUrl.trim();
  if (/^(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\//i.test(normalizedUrl)) {
    normalizedUrl = `https://${normalizedUrl}`;
  }

  try {
    const url = new URL(normalizedUrl);
    const hostname = url.hostname.toLowerCase();

    if (!YOUTUBE_HOSTS.has(hostname)) {
      return null;
    }

    let videoId = null;
    if (hostname === 'youtu.be' || hostname === 'www.youtu.be') {
      videoId = url.pathname.split('/').filter(Boolean)[0];
    } else {
      videoId = url.searchParams.get('v');

      if (!videoId) {
        const pathParts = url.pathname.split('/').filter(Boolean);
        if (['embed', 'shorts', 'live', 'v'].includes(pathParts[0])) {
          videoId = pathParts[1];
        }
      }
    }

    return YOUTUBE_ID_PATTERN.test(videoId || '') ? videoId : null;
  } catch (_error) {
    return null;
  }
}

const productVideoModalController = {
  modal: null,
  host: null,
  activeCard: null,
  visibilityListenerAttached: false,

  getModal() {
    const modal = document.getElementById('product-card-video-modal');
    const host = modal?.querySelector('[data-product-card-video-host]');

    if (!modal || !host) {
      return null;
    }

    this.modal = modal;
    this.host = host;

    if (!this.visibilityListenerAttached) {
      modal.addEventListener('modalVisibilityChanged', (event) => {
        if (event.detail === false) {
          this.reset();
        }
      });
      this.visibilityListenerAttached = true;
    }

    return modal;
  },

  open(card, videoId, iframeTitle) {
    if (!YOUTUBE_ID_PATTERN.test(videoId || '')) {
      return false;
    }

    const modal = this.getModal();
    if (!modal || typeof modal.open !== 'function') {
      this.reset();
      return false;
    }

    this.reset();

    const iframe = document.createElement('iframe');
    iframe.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&playsinline=1&rel=0`;
    iframe.title = iframeTitle;
    iframe.allow = 'accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture';
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';

    this.activeCard = card;
    this.host.replaceChildren(iframe);

    try {
      modal.open();
      return true;
    } catch (_error) {
      this.reset();
      return false;
    }
  },

  reset() {
    const iframe = this.host?.querySelector('iframe');
    if (iframe) {
      iframe.src = 'about:blank';
      iframe.remove();
    }

    this.host?.replaceChildren();
    this.activeCard = null;
  },

  releaseCard(card) {
    if (this.activeCard !== card) {
      return;
    }

    if (this.modal && typeof this.modal.close === 'function') {
      this.modal.close();
    }
    this.reset();
  },
};

class ProductCard extends HTMLElement {
  constructor() {
    super();
    this.connectionController = null;
    this.renderController = null;
    this.renderGeneration = 0;
    this.galleryFrame = null;
    this.suppressClickTimer = null;
    this.observedMediaTarget = null;
    this.activeMediaIndex = 0;
    this.isInitialized = false;
    this.languageCallbackRegistered = false;
  }

  connectedCallback() {
    this.connectionController?.abort();
    this.connectionController = new AbortController();

    try {
      this.product = this.product || JSON.parse(this.getAttribute('product'));
    } catch (_error) {
      return;
    }

    if (!this.product) {
      return;
    }

    if (this.isInitialized) {
      this.render();
      return;
    }

    if (window.app?.status === 'ready') {
      this.onReady();
    } else {
      document.addEventListener('theme::ready', () => {
        if (this.isConnected) {
          this.onReady();
        }
      }, { once: true, signal: this.connectionController.signal });
    }
  }

  disconnectedCallback() {
    this.connectionController?.abort();
    this.teardownRender();
    this.renderGeneration += 1;
    productVideoModalController.releaseCard(this);
  }

  onReady() {
    if (this.isInitialized) {
      this.render();
      return;
    }

    this.isInitialized = true;
    this.fitImageHeight = salla.config.get('store.settings.product.fit_type');
    this.placeholder = salla.url.asset(salla.config.get('theme.settings.placeholder'));
    this.getProps();

    this.source = salla.config.get('page.slug');
    if (this.source === 'landing-page') {
      this.hideAddBtn = true;
      this.showQuantity = window.showQuantity;
    }

    if (!this.languageCallbackRegistered) {
      this.languageCallbackRegistered = true;
      salla.lang.onLoaded(() => {
        this.loadTranslations();
        if (this.isConnected) {
          this.render();
        }
      });
    }

    this.loadTranslations();
    this.render();
  }

  loadTranslations() {
    this.remained = salla.lang.get('pages.products.remained');
    this.donationAmount = salla.lang.get('pages.products.donation_amount');
    this.startingPrice = salla.lang.get('pages.products.starting_price');
    this.addToCart = salla.lang.get('pages.cart.add_to_cart');
    this.outOfStock = salla.lang.get('pages.products.out_of_stock');
    this.watchVideo = salla.lang.get('pages.products.watch_video');
    this.productVideo = salla.lang.get('pages.products.product_video');
    this.productImages = salla.lang.get('pages.products.product_images');
    this.showImagePosition = salla.lang.get('pages.products.show_image_position');
  }

  teardownRender() {
    productVideoModalController.releaseCard(this);
    this.renderController?.abort();
    this.renderController = null;

    if (this.galleryFrame !== null) {
      cancelAnimationFrame(this.galleryFrame);
      this.galleryFrame = null;
    }

    if (this.suppressClickTimer !== null) {
      clearTimeout(this.suppressClickTimer);
      this.suppressClickTimer = null;
    }

    unobserveMediaTarget(this.observedMediaTarget);
    this.observedMediaTarget = null;
    this.dragState = null;
    this.suppressNextImageClick = false;
  }

  initCircleBar() {
    const qty = this.product.quantity;
    const total = qty > 100 ? qty * 2 : 100;
    const bar = this.querySelector('.s-product-card-content-pie-svg-bar');

    if (bar) {
      bar.style.strokeDashoffset = 100 - ((qty / total) * 100);
    }
  }

  formatDate(date) {
    const value = new Date(date);
    return `${value.getFullYear()}-${value.getMonth() + 1}-${value.getDate()}`;
  }

  getProductBadge() {
    if (this.product?.preorder?.label) {
      return `<div class="s-product-card-promotion-title">${this.product.preorder.label}</div>`;
    }

    if (this.product.promotion_title) {
      return `<div class="s-product-card-promotion-title">${this.product.promotion_title}</div>`;
    }
    if (this.showQuantity && this.product?.quantity) {
      return `<div class="s-product-card-quantity">${this.remained} ${salla.helpers.number(this.product.quantity)}</div>`;
    }
    if (this.showQuantity && this.product?.is_out_of_stock) {
      return `<div class="s-product-card-out-badge">${this.outOfStock}</div>`;
    }
    return '';
  }

  getPriceFormat(price) {
    if (!price || price === 0) {
      return salla.config.get('store.settings.product.show_price_as_dash') ? '-' : '';
    }

    return salla.money(price);
  }

  getProductPrice() {
    if (this.product.is_on_sale) {
      return `<div class="s-product-card-sale-price">
                <h4>${this.getPriceFormat(this.product.sale_price)}</h4>
                <span>${this.getPriceFormat(this.product?.regular_price)}</span>
              </div>`;
    }

    if (this.product.starting_price) {
      return `<div class="s-product-card-starting-price">
                <p>${this.startingPrice}</p>
                <h4>${this.getPriceFormat(this.product.starting_price)}</h4>
              </div>`;
    }

    return `<h4 class="s-product-card-price">${this.getPriceFormat(this.product?.price)}</h4>`;
  }

  getAddButtonLabel() {
    if (this.product.has_preorder_campaign) {
      return salla.lang.get('pages.products.pre_order_now');
    }

    if (this.product.status === 'sale' && this.product.type === 'booking') {
      return salla.lang.get('pages.cart.book_now');
    }

    if (this.product.status === 'sale') {
      return salla.lang.get('pages.cart.add_to_cart');
    }

    if (this.product.type !== 'donating') {
      return salla.lang.get('pages.products.out_of_stock');
    }

    return salla.lang.get('pages.products.donation_exceed');
  }

  getProps() {
    this.horizontal = this.hasAttribute('horizontal');
    this.shadowOnHover = this.hasAttribute('shadowOnHover');
    this.hideAddBtn = this.hasAttribute('hideAddBtn');
    this.fullImage = this.hasAttribute('fullImage');
    this.minimal = this.hasAttribute('minimal');
    this.isSpecial = this.hasAttribute('isSpecial');
    this.showQuantity = this.hasAttribute('showQuantity');
  }

  escapeHTML(value = '') {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  isVideoMedia(media) {
    return Boolean(media?.video_url) || String(media?.type || '').toLowerCase() === 'video';
  }

  getFallbackMedia() {
    return {
      url: this.product?.image?.url || this.product?.thumbnail || this.placeholder || '',
      alt: this.product?.image?.alt || this.product?.name || '',
    };
  }

  getVisualMedia() {
    const fallback = this.getFallbackMedia();

    if (!this.mediaFeatureEnabled || !Array.isArray(this.product?.images)) {
      return [fallback];
    }

    const seenUrls = new Set();
    const images = [];
    let preservePrimaryImage = Boolean(fallback.url);
    try {
      preservePrimaryImage = preservePrimaryImage && !salla.url.is_placeholder(fallback.url);
    } catch (_error) {
      // A non-empty primary URL remains the safest fallback if placeholder detection fails.
    }

    if (preservePrimaryImage) {
      seenUrls.add(fallback.url);
      images.push(fallback);
    }

    const sortedMedia = [...this.product.images].sort((first, second) => {
      if (Boolean(first?.main) !== Boolean(second?.main)) {
        return first?.main ? -1 : 1;
      }
      return Number(first?.sort || 0) - Number(second?.sort || 0);
    });

    sortedMedia.forEach((media) => {
      const url = typeof media?.url === 'string' ? media.url.trim() : '';
      if (!url || this.isVideoMedia(media) || seenUrls.has(url) || (preservePrimaryImage && media?.main)) {
        return;
      }

      seenUrls.add(url);
      images.push({
        url,
        alt: media.alt || fallback.alt || this.product?.name || '',
      });
    });

    return images.length ? images : [fallback];
  }

  getProductVideoId() {
    if (!this.mediaFeatureEnabled || !Array.isArray(this.product?.images)) {
      return null;
    }

    for (const media of this.product.images) {
      if (!this.isVideoMedia(media)) {
        continue;
      }

      for (const candidate of getVideoUrlCandidates(media.video_url)) {
        const videoId = extractYouTubeId(candidate);
        if (videoId) {
          return videoId;
        }
      }
    }

    return null;
  }

  getImageFitClass(url) {
    let fitType = this.fitImageHeight || 'cover';
    try {
      fitType = salla.url.is_placeholder(url) ? 'contain' : fitType;
    } catch (_error) {
      // Keep the configured fit type when the URL helper cannot inspect malformed media.
    }
    return `s-product-card-image-${fitType}`;
  }

  getImagePositionLabel(index, total) {
    const currentValue = salla.helpers.number(index + 1);
    const totalValue = salla.helpers.number(total);
    return String(this.showImagePosition || '')
      .replace(':current', currentValue)
      .replace(':total', totalValue);
  }

  renderImage(media, index) {
    const source = index === 0
      ? `src="${this.escapeHTML(media.url)}"`
      : `data-src="${this.escapeHTML(media.url)}"`;

    return `<img
      class="${this.getImageFitClass(media.url)}"
      ${source}
      alt="${this.escapeHTML(media.alt || this.product?.name)}"
      loading="lazy"
      decoding="async"
    />`;
  }

  renderMedia(mediaItems) {
    const productUrl = this.escapeHTML(this.product?.url || '');
    const productLabel = this.escapeHTML(this.product?.image?.alt || this.product?.name || '');

    if (mediaItems.length === 1) {
      return `<a href="${productUrl}" aria-label="${productLabel}" class="s-product-card-media-slide">
        ${this.renderImage(mediaItems[0], 0)}
      </a>`;
    }

    const slides = mediaItems.map((media, index) => `
      <a href="${productUrl}"
        aria-label="${this.escapeHTML(media.alt || this.product?.name)}"
        class="s-product-card-media-slide"
        data-media-index="${index}">
        ${this.renderImage(media, index)}
      </a>`).join('');

    const dots = mediaItems.map((_media, index) => `
      <button type="button"
        class="s-product-card-media-dot${index === 0 ? ' is-active' : ''}"
        data-media-dot="${index}"
        aria-label="${this.escapeHTML(this.getImagePositionLabel(index, mediaItems.length))}"
        aria-current="${index === 0 ? 'true' : 'false'}"
        tabindex="${index === 0 ? '0' : '-1'}">
      </button>`).join('');

    return `<div class="s-product-card-media" role="group" aria-label="${this.escapeHTML(this.productImages)}">
      <div class="s-product-card-media-track">${slides}</div>
      <div class="s-product-card-media-indicators">
        <div class="s-product-card-media-dots" role="group" aria-label="${this.escapeHTML(this.productImages)}">
          ${dots}
        </div>
      </div>
    </div>`;
  }

  renderVideoButton(videoId) {
    if (!videoId || this.hideAddBtn || !this.mediaFeatureEnabled) {
      return '';
    }

    const label = `${this.watchVideo}: ${this.product?.name || ''}`;
    return `<button type="button"
      class="s-product-card-video-btn"
      data-product-video-id="${videoId}"
      aria-haspopup="dialog"
      aria-controls="product-card-video-modal"
      aria-label="${this.escapeHTML(label)}">
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M8 5.5v13l10-6.5z"></path>
      </svg>
    </button>`;
  }

  render() {
    if (!this.product) {
      return;
    }

    this.teardownRender();
    this.renderGeneration += 1;
    const generation = this.renderGeneration;
    this.renderController = new AbortController();
    const { signal } = this.renderController;

    this.mediaFeatureEnabled = !this.closest('custom-main-menu');
    const mediaItems = this.getVisualMedia();
    const videoId = this.getProductVideoId();

    this.classList.add('s-product-card-entry');
    this.setAttribute('id', this.product.id);
    if (!this.horizontal && !this.fullImage && !this.minimal) this.classList.add('s-product-card-vertical');
    if (this.horizontal && !this.fullImage && !this.minimal) this.classList.add('s-product-card-horizontal');
    if (this.fitImageHeight && !this.isSpecial && !this.fullImage && !this.minimal) this.classList.add('s-product-card-fit-height');
    if (this.isSpecial) this.classList.add('s-product-card-special');
    if (this.fullImage) this.classList.add('s-product-card-full-image');
    if (this.minimal) this.classList.add('s-product-card-minimal');
    if (this.product?.donation) this.classList.add('s-product-card-donation');
    if (this.shadowOnHover) this.classList.add('s-product-card-shadow');
    if (this.product?.is_out_of_stock) this.classList.add('s-product-card-out-of-stock');

    this.isInWishlist = !salla.config.isGuest() && salla.storage.get('salla::wishlist', []).includes(Number(this.product.id));
    this.effectiveStatus = (this.product.is_out_of_stock && window.notify_when_available_in_card && !['donating', 'financial_support'].includes(this.product?.type))
      ? 'out-and-notify'
      : this.product.status;

    const hasGallery = mediaItems.length > 1;
    this.innerHTML = `
      <div class="${!this.fullImage ? 's-product-card-image' : 's-product-card-image-full'}">
        ${this.renderMedia(mediaItems)}
        ${!this.fullImage && !this.minimal ? this.getProductBadge() : ''}
        ${this.fullImage ? `<a href="${this.escapeHTML(this.product?.url || '')}" aria-label="${this.escapeHTML(this.product?.name)}" class="s-product-card-overlay${hasGallery ? ' s-product-card-overlay--media' : ''}"></a>` : ''}
        ${!this.horizontal && !this.fullImage ? `
          <salla-button
            shape="icon"
            fill="outline"
            color="light"
            name="product-name-${this.product.id}"
            aria-label="Add or remove to wishlist"
            class="s-product-card-wishlist-btn animated ${this.isInWishlist ? 's-product-card-wishlist-added pulse-anime' : 'not-added un-favorited'}"
            onclick="salla.wishlist.toggle(${this.product.id})"
            data-id="${this.product.id}">
            <i class="sicon-heart"></i>
          </salla-button>` : ''}
      </div>
      <div class="s-product-card-content">
        ${this.isSpecial && this.product?.quantity ? `
          <div class="s-product-card-content-pie">
            <span><b>${salla.helpers.number(this.product.quantity)}</b>${this.remained}</span>
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -1 36 34" class="s-product-card-content-pie-svg">
              <circle cx="16" cy="16" r="15.9155" class="s-product-card-content-pie-svg-base"></circle>
              <circle cx="16" cy="16" r="15.9155" class="s-product-card-content-pie-svg-bar"></circle>
            </svg>
          </div>` : ''}

        <div class="s-product-card-content-main ${this.isSpecial ? 's-product-card-content-extra-padding' : ''}">
          <h3 class="s-product-card-content-title">
            <a href="${this.product?.url}">${this.product?.name}</a>
          </h3>
          ${this.product?.subtitle && !this.minimal ? `<p class="s-product-card-content-subtitle opacity-80">${this.product.subtitle}</p>` : ''}
        </div>

        ${this.product?.donation && !this.minimal && !this.fullImage ? `
          <salla-progress-bar donation=${JSON.stringify(this.product.donation)}></salla-progress-bar>
          <div class="s-product-card-donation-input">
            ${this.product.donation?.can_donate && this.product.donation?.custom_amount_enabled ? `
              <label for="donation-amount-${this.product.id}">${this.donationAmount} <span>*</span></label>
              <input type="text"
                id="donation-amount-${this.product.id}"
                name="donating_amount"
                class="s-form-control"
                placeholder="${this.donationAmount}" />` : ''}
          </div>` : ''}

        <div class="s-product-card-content-sub ${this.isSpecial ? 's-product-card-content-extra-padding' : ''}">
          ${this.product?.donation?.can_donate ? '' : this.getProductPrice()}
          ${this.product?.rating?.stars ? `
            <div class="s-product-card-rating">
              <i class="sicon-star2 before:text-orange-300"></i>
              <span>${this.product.rating.stars}</span>
            </div>` : ''}
        </div>

        ${this.isSpecial && this.product.discount_ends ? `
          <salla-count-down date="${this.formatDate(this.product.discount_ends)}" end-of-day="true" boxed="true" labeled="true"></salla-count-down>` : ''}

        ${!this.hideAddBtn ? `
          <div class="s-product-card-content-footer gap-2">
            ${this.renderVideoButton(videoId)}
            <salla-add-product-button fill="outline" width="wide"
              product-id="${this.product.id}"
              product-status="${this.effectiveStatus}"
              product-type="${this.product.type}">
              ${this.product.status === 'sale' ? `<i class="text-base sicon-${this.product.type === 'booking' ? 'calendar-time' : 'shopping-bag'}"></i>` : ''}
              <span>${this.product.add_to_cart_label || this.getAddButtonLabel()}</span>
            </salla-add-product-button>

            ${this.horizontal || this.fullImage ? `
              <salla-button
                shape="icon"
                fill="outline"
                color="light"
                id="card-wishlist-btn-${this.product.id}-horizontal"
                aria-label="Add or remove to wishlist"
                class="s-product-card-wishlist-btn animated ${this.isInWishlist ? 's-product-card-wishlist-added pulse-anime' : 'not-added un-favorited'}"
                onclick="salla.wishlist.toggle(${this.product.id})"
                data-id="${this.product.id}">
                <i class="sicon-heart"></i>
              </salla-button>` : ''}
          </div>` : ''}
      </div>`;

    this.querySelectorAll('[name="donating_amount"]').forEach((element) => {
      element.addEventListener('input', (event) => {
        salla.helpers.inputDigitsOnly(event.target);
        event.target
          .closest('.s-product-card-content')
          ?.querySelector('salla-add-product-button')
          ?.setAttribute('donating-amount', event.target.value);
      }, { signal });
    });

    if (this.product?.quantity && this.isSpecial) {
      this.initCircleBar();
    }

    this.querySelectorAll('.s-product-card-wishlist-btn').forEach((button) => {
      button.addEventListener('click', () => {
        const willBeAdded = !button.classList.contains('s-product-card-wishlist-added');
        app.toggleElementClassIf(button, 's-product-card-wishlist-added', 'not-added', () => willBeAdded);
        app.toggleElementClassIf(button, 'pulse-anime', 'un-favorited', () => willBeAdded);
      }, { signal });
    });

    const videoButton = this.querySelector('.s-product-card-video-btn');
    videoButton?.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const id = event.currentTarget.dataset.productVideoId;
      const title = `${this.productVideo}: ${this.product?.name || ''}`;
      productVideoModalController.open(this, id, title);
    }, { signal });

    if (hasGallery) {
      this.setupGallery(generation, signal);
    }
  }

  setupGallery(generation, signal) {
    const track = this.querySelector('.s-product-card-media-track');
    if (!track) {
      return;
    }

    this.activeMediaIndex = 0;
    this.observedMediaTarget = track;
    observeMediaTarget(this, track, generation);

    track.addEventListener('scroll', () => {
      if (this.galleryFrame !== null) {
        return;
      }

      this.galleryFrame = requestAnimationFrame(() => {
        this.galleryFrame = null;
        if (this.isConnected && generation === this.renderGeneration) {
          this.syncActiveMedia();
        }
      });
    }, { passive: true, signal });

    track.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
      this.dragState = { x: event.clientX, y: event.clientY };
      this.hydrateAround(this.activeMediaIndex, generation);
    }, { signal });

    track.addEventListener('pointerup', (event) => {
      if (!this.dragState) {
        return;
      }

      const horizontalDistance = Math.abs(event.clientX - this.dragState.x);
      const verticalDistance = Math.abs(event.clientY - this.dragState.y);
      this.dragState = null;

      if (horizontalDistance > 8 && horizontalDistance > verticalDistance) {
        this.suppressNextImageClick = true;
        this.suppressClickTimer = setTimeout(() => {
          this.suppressNextImageClick = false;
          this.suppressClickTimer = null;
        }, 500);
      }
    }, { signal });

    track.addEventListener('pointercancel', () => {
      this.dragState = null;
    }, { signal });

    track.addEventListener('click', (event) => {
      if (!this.suppressNextImageClick || !event.target.closest('a')) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      this.suppressNextImageClick = false;
      if (this.suppressClickTimer !== null) {
        clearTimeout(this.suppressClickTimer);
        this.suppressClickTimer = null;
      }
    }, { capture: true, signal });

    this.querySelectorAll('[data-media-dot]').forEach((button) => {
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.goToMedia(Number(event.currentTarget.dataset.mediaDot), generation);
      }, { signal });

      button.addEventListener('keydown', (event) => {
        const lastIndex = this.querySelectorAll('[data-media-dot]').length - 1;
        const isRtl = getComputedStyle(track).direction === 'rtl';
        let targetIndex = null;

        if (event.key === 'Home') targetIndex = 0;
        if (event.key === 'End') targetIndex = lastIndex;
        if (event.key === 'ArrowRight') targetIndex = this.activeMediaIndex + (isRtl ? -1 : 1);
        if (event.key === 'ArrowLeft') targetIndex = this.activeMediaIndex + (isRtl ? 1 : -1);

        if (targetIndex === null) {
          return;
        }

        event.preventDefault();
        targetIndex = Math.max(0, Math.min(lastIndex, targetIndex));
        this.goToMedia(targetIndex, generation, true);
      }, { signal });
    });
  }

  hydrateMedia(index, generation = this.renderGeneration) {
    if (!this.isConnected || generation !== this.renderGeneration || index < 0) {
      return;
    }

    const image = this.querySelectorAll('.s-product-card-media-slide img')[index];
    if (!image?.dataset?.src) {
      return;
    }

    image.src = image.dataset.src;
    image.removeAttribute('data-src');
  }

  hydrateAround(index, generation = this.renderGeneration) {
    this.hydrateMedia(index, generation);
    this.hydrateMedia(index - 1, generation);
    this.hydrateMedia(index + 1, generation);
  }

  syncActiveMedia() {
    const track = this.querySelector('.s-product-card-media-track');
    const slides = [...this.querySelectorAll('.s-product-card-media-slide')];
    if (!track || !slides.length) {
      return;
    }

    const trackRect = track.getBoundingClientRect();
    const trackCenter = trackRect.left + (trackRect.width / 2);
    const activeIndex = slides.reduce((closestIndex, slide, index) => {
      const slideRect = slide.getBoundingClientRect();
      const distance = Math.abs((slideRect.left + (slideRect.width / 2)) - trackCenter);
      const closestRect = slides[closestIndex].getBoundingClientRect();
      const closestDistance = Math.abs((closestRect.left + (closestRect.width / 2)) - trackCenter);
      return distance < closestDistance ? index : closestIndex;
    }, 0);

    if (activeIndex !== this.activeMediaIndex) {
      this.setActiveMedia(activeIndex);
    }
  }

  setActiveMedia(index, focus = false) {
    const dots = [...this.querySelectorAll('[data-media-dot]')];
    const activeDot = dots[index];
    if (!activeDot) {
      return;
    }

    this.activeMediaIndex = index;
    dots.forEach((dot, dotIndex) => {
      const isActive = dotIndex === index;
      dot.classList.toggle('is-active', isActive);
      dot.setAttribute('aria-current', isActive ? 'true' : 'false');
      dot.tabIndex = isActive ? 0 : -1;
    });

    this.hydrateAround(index);
    this.centerDot(activeDot);
    if (focus) {
      activeDot.focus({ preventScroll: true });
    }
  }

  centerDot(dot) {
    const rail = dot.closest('.s-product-card-media-dots');
    if (!rail) {
      return;
    }

    const railRect = rail.getBoundingClientRect();
    const dotRect = dot.getBoundingClientRect();
    const delta = (dotRect.left + (dotRect.width / 2)) - (railRect.left + (railRect.width / 2));
    rail.scrollBy({ left: delta, behavior: 'smooth' });
  }

  goToMedia(index, generation = this.renderGeneration, focus = false) {
    if (generation !== this.renderGeneration) {
      return;
    }

    const track = this.querySelector('.s-product-card-media-track');
    const slide = this.querySelectorAll('.s-product-card-media-slide')[index];
    if (!track || !slide) {
      return;
    }

    this.hydrateAround(index, generation);
    const trackRect = track.getBoundingClientRect();
    const slideRect = slide.getBoundingClientRect();
    const delta = (slideRect.left + (slideRect.width / 2)) - (trackRect.left + (trackRect.width / 2));
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    track.scrollBy({ left: delta, behavior: reduceMotion ? 'auto' : 'smooth' });
    this.setActiveMedia(index, focus);
  }
}

customElements.define('custom-salla-product-card', ProductCard);

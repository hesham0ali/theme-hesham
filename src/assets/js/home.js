import "lite-youtube-embed";
import BasePage from "./base-page";
import Lightbox from "fslightbox";
window.fslightbox = Lightbox;

class Home extends BasePage {
    onReady() {
        this.initFeaturedTabs();
        this.initFaqAccordions();
    }

    /**
     * used in views/components/home/featured-products-style*.twig
     */
    initFeaturedTabs() {
        app.all('.tab-trigger', el => {
            el.addEventListener('click', ({ currentTarget: btn }) => {
                let id = btn.dataset.componentId;
                // btn.setAttribute('fill', 'solid');
                app.toggleClassIf(`#${id} .tabs-wrapper>div`, 'is-active opacity-0 translate-y-3', 'inactive', tab => tab.id == btn.dataset.target)
                    .toggleClassIf(`#${id} .tab-trigger`, 'is-active', 'inactive', tabBtn => tabBtn == btn);

                // fadeIn active tabe
                setTimeout(() => app.toggleClassIf(`#${id} .tabs-wrapper>div`, 'opacity-100 translate-y-0', 'opacity-0 translate-y-3', tab => tab.id == btn.dataset.target), 100);
            })
        });
        document.querySelectorAll('.s-block-tabs').forEach(block => block.classList.add('tabs-initialized'));
    }

    initFaqAccordions() {
        const animations = new WeakMap();
        const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

        app.all('.faq__item', details => {
            const summary = details.querySelector('.faq__question');
            const answer = details.querySelector('.faq__answer');

            if (!summary || !answer) {
                return;
            }

            summary.addEventListener('keydown', event => {
                if (event.key !== 'Enter' && event.key !== ' ') {
                    return;
                }

                event.preventDefault();
                summary.click();
            });

            summary.addEventListener('click', event => {
                // Keep keyboard activation fully native; animate pointer activation only.
                if (event.detail === 0 || reduceMotion.matches || typeof details.animate !== 'function') {
                    return;
                }

                event.preventDefault();
                animations.get(details)?.finish();

                const isClosing = details.open;
                const startHeight = details.offsetHeight;

                if (!isClosing) {
                    details.open = true;
                }

                const endHeight = isClosing
                    ? summary.offsetHeight
                    : summary.offsetHeight + answer.offsetHeight;

                details.style.overflow = 'hidden';
                const animation = details.animate(
                    {height: [`${startHeight}px`, `${endHeight}px`]},
                    {duration: 240, easing: 'cubic-bezier(0.4, 0, 0.2, 1)'}
                );

                animations.set(details, animation);
                animation.onfinish = () => {
                    if (isClosing) {
                        details.open = false;
                    }

                    details.style.height = '';
                    details.style.overflow = '';
                    animations.delete(details);
                };
            });
        });
    }
}

Home.initiateWhenReady(['index']);

/**
 * Motion foundation: GSAP (+ ScrollTrigger, MotionPath, SplitText), Lenis smooth scrolling, native View
 * Transitions between routes, and scroll reveals. Everything is skipped when the visitor prefers reduced
 * motion — content is always visible without animation.
 *
 * CSP note: GSAP and Lenis write styles through the CSSOM (element.style), which `style-src 'self'` allows;
 * no inline <style> or style="" attributes are created.
 */
import { gsap } from 'gsap';
import { MotionPathPlugin } from 'gsap/MotionPathPlugin';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { SplitText } from 'gsap/SplitText';
import Lenis from 'lenis';
import { flushSync } from 'react-dom';

gsap.registerPlugin(ScrollTrigger, MotionPathPlugin, SplitText);

export { gsap, ScrollTrigger, SplitText };

export function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

let lenis: Lenis | null = null;

/** Start smooth scrolling synced to GSAP's ticker. Returns a cleanup function. */
export function startSmoothScroll(): () => void {
  document.documentElement.classList.add('js-motion');
  if (prefersReducedMotion() || lenis !== null) {
    return () => undefined;
  }
  const instance = new Lenis({ autoRaf: false, anchors: { offset: -88 }, lerp: 0.12 });
  lenis = instance;
  instance.on('scroll', () => {
    ScrollTrigger.update();
  });
  const tick = (time: number): void => {
    instance.raf(time * 1000);
  };
  gsap.ticker.add(tick);
  gsap.ticker.lagSmoothing(0);
  return () => {
    gsap.ticker.remove(tick);
    instance.destroy();
    lenis = null;
  };
}

export function scrollToTop(): void {
  if (lenis === null) {
    window.scrollTo(0, 0);
  } else {
    lenis.scrollTo(0, { immediate: true, force: true });
  }
}

/** Run a DOM-changing update inside a View Transition when the browser supports it. */
export function withViewTransition(update: () => void): void {
  if (typeof document.startViewTransition !== 'function' || prefersReducedMotion()) {
    update();
    return;
  }
  const transition = document.startViewTransition(() => {
    flushSync(update);
  });
  // A newer navigation skips the running transition; that is expected, not an error.
  const ignore = (): undefined => undefined;
  transition.ready.catch(ignore);
  transition.finished.catch(ignore);
  transition.updateCallbackDone.catch(ignore);
}

/**
 * Reveal `[data-reveal]` elements as they scroll into view (CSS does the animation). Watches the
 * document for elements rendered later. Returns a cleanup function.
 */
export function startReveals(root: HTMLElement): () => void {
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-revealed');
          observer.unobserve(entry.target);
        }
      }
    },
    { rootMargin: '0px 0px -8% 0px' },
  );
  const scan = (): void => {
    for (const element of root.querySelectorAll('[data-reveal]:not(.is-revealed)')) {
      observer.observe(element);
    }
  };
  scan();
  const mutations = new MutationObserver(scan);
  mutations.observe(root, { childList: true, subtree: true });
  return () => {
    observer.disconnect();
    mutations.disconnect();
  };
}

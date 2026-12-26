import { useEffect, useState } from 'react';

export function useSiteMotion() {
  const [paused, setPaused] = useState(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setPaused(preference.matches);
    preference.addEventListener('change', update);
    return () => preference.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    if (paused || !('IntersectionObserver' in window)) return;
    const animations = new Set<Animation>();
    const observer = new IntersectionObserver(
      entries => {
        entries.forEach(entry => {
          if (!entry.isIntersecting) return;
          const animation = entry.target.animate(
            [
              { opacity: 0.2, transform: 'translateY(32px)' },
              { opacity: 1, transform: 'translateY(0)' },
            ],
            { duration: 850, easing: 'cubic-bezier(.16,1,.3,1)' },
          );
          animations.add(animation);
          animation.onfinish = () => animations.delete(animation);
          observer.unobserve(entry.target);
        });
      },
      { threshold: 0.12 },
    );
    document
      .querySelectorAll(
        '.section-heading, .walkthrough-copy, .scene-stage, .ways-grid article, .account-art, .wallet-copy, .demo-player, .faq-grid > div, .download-callout, .footer-wordmark',
      )
      .forEach(element => observer.observe(element));
    return () => {
      observer.disconnect();
      animations.forEach(animation => animation.cancel());
    };
  }, [paused]);
  return { paused, toggleMotion: () => setPaused(value => !value) };
}

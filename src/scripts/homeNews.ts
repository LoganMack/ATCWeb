/** Makes the homepage news card's stories take turns. Imported by index.astro only. */
import { startCycle } from './cycle';
import { createSwap } from './cycleSwap';

/** The series logo sits behind each cover, so hiding one that can't load shows it. */
function hideBrokenCover(cover: HTMLImageElement): void {
  const hide = () => (cover.hidden = true);
  if (cover.complete && cover.naturalWidth === 0 && cover.loading !== 'lazy') hide();
  cover.addEventListener('error', hide);
}

export function initHomeNews(): void {
  const card = document.querySelector<HTMLElement>('[data-home-news]');
  const content = card?.querySelector<HTMLElement>('[data-home-news-stories]');
  const controls = card?.querySelector<HTMLElement>('[data-cycle-controls]');
  if (!card || !content || !controls || card.dataset.bound === 'true') return;
  card.dataset.bound = 'true';
  const stories = [...content.querySelectorAll<HTMLElement>('[data-home-news-story]')];
  const coverOf = (index: number) => stories[index].querySelector<HTMLImageElement>('[data-home-news-cover]');
  stories.forEach((_, i) => {
    const cover = coverOf(i);
    if (cover) hideBrokenCover(cover);
  });
  startCycle({
    count: stories.length,
    // A cross-fade for visitors whose device asks for less motion.
    show: createSwap(
      stories,
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'fade' : 'slide',
    ),
    describe: (index) => stories[index].dataset.title ?? '',
    // A hidden lazy picture is not fetched until its story shows.
    preload: (index) => {
      const cover = coverOf(index);
      if (cover) cover.loading = 'eager';
    },
    // The owner's choice, whatever the device asks for; Pause is beside them.
    alwaysPlay: true,
    ownChange: true,
    holdArea: card,
    content,
    controls,
  });
}

if (typeof document !== 'undefined') document.addEventListener('astro:page-load', initHomeNews);

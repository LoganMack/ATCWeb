/** The change from one item of a cycle (cycle.ts) to another: both are on screen while it lasts. */

export type SwapEffect = 'slide' | 'fade';
const MS: Record<SwapEffect, number> = { slide: 500, fade: 900 };

/**
 * Returns the function that shows `items[index]`: it slides in from the side it is on as the last one slides out, or
 * the two cross-fade. The items share a box with class `cycle-stack`, and the first is showing already.
 */
export function createSwap(items: HTMLElement[], effect: SwapEffect) {
  let shown = 0;
  let running: Animation[] = [];

  const settle = () => {
    running.forEach((animation) => animation.cancel());
    running = [];
    items.forEach((item, i) => {
      item.hidden = i !== shown;
      item.inert = false;
      item.classList.remove('cycle-leaving');
    });
  };

  return (index: number, forward: boolean): void => {
    if (index === shown) return;
    const leaving = items[shown];
    const arriving = items[index];
    shown = index;
    settle();
    if (!arriving.animate) return;

    leaving.hidden = false;
    leaving.inert = true;
    leaving.classList.add('cycle-leaving');
    const side = forward ? 100 : -100;
    const [out, into]: Keyframe[][] =
      effect === 'slide'
        ? [
            [{ transform: 'none' }, { transform: `translateX(${-side}%)` }],
            [{ transform: `translateX(${side}%)` }, { transform: 'none' }],
          ]
        : [
            [{ opacity: 1 }, { opacity: 0 }],
            [{ opacity: 0 }, { opacity: 1 }],
          ];
    const timing = { duration: MS[effect], easing: 'ease-in-out', fill: 'both' as const };
    running = [leaving.animate(out, timing), arriving.animate(into, timing)];
    running[1].onfinish = settle;
  };
}

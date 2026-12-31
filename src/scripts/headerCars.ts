/** Makes the liveries in the driver profile's header take turns. Imported by drivers/[id].astro only. */
import { startCycle } from './cycle';
import { createSwap } from './cycleSwap';

export function initHeaderCars(): void {
  const block = document.querySelector<HTMLElement>('[data-header-cars]');
  const controls = block?.querySelector<HTMLElement>('[data-cycle-controls]');
  if (!block || !controls || block.dataset.bound === 'true') return;
  block.dataset.bound = 'true';
  const cars = [...block.querySelectorAll<HTMLImageElement>('[data-header-car]')];
  // One that can't load leaves its turn empty.
  for (const car of cars) car.addEventListener('error', () => (car.style.visibility = 'hidden'));
  startCycle({
    count: cars.length,
    show: createSwap(cars, 'fade'),
    describe: (index) => cars[index].dataset.title ?? '',
    // A hidden lazy picture is not fetched until its turn.
    preload: (index) => (cars[index].loading = 'eager'),
    // A cross-fade moves nothing, so it plays for visitors who ask for less motion too; Pause is beside it.
    alwaysPlay: true,
    ownChange: true,
    holdArea: block,
    content: block,
    controls,
  });
}

if (typeof document !== 'undefined') document.addEventListener('astro:page-load', initHeaderCars);

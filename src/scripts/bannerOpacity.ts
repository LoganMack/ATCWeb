/** The Banner Opacity slider on Site Properties: shows the value and fades the preview as it moves. */
export function initBannerOpacity(): void {
  const form = document.querySelector<HTMLFormElement>('[data-banner-opacity]');
  const slider = form?.querySelector<HTMLInputElement>('input[type="range"]');
  if (!form || !slider) return;
  const update = () => {
    const text = `${slider.value}%`;
    const output = form.querySelector('output');
    if (output) output.textContent = text;
    slider.setAttribute('aria-valuetext', text);
    const preview = form.querySelector<HTMLElement>('[data-banner-opacity-preview]');
    if (preview) preview.style.opacity = String(Number(slider.value) / 100);
  };
  slider.addEventListener('input', update);
  // The browser can put back a value from before a reload.
  update();
}

if (typeof document !== 'undefined') document.addEventListener('astro:page-load', initBannerOpacity);

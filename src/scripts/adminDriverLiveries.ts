// The Clear name dialog on a driver's admin page (src/components/AdminLiveries.astro).

function onClick(e: MouseEvent): void {
  const target = e.target;
  const dialog = document.querySelector<HTMLDialogElement>('dialog[data-clear-livery-dialog]');
  if (!(target instanceof Element) || !dialog) return;
  const button = target.closest<HTMLElement>('[data-clear-livery-name]');
  if (button) {
    const text = dialog.querySelector('[data-clear-livery-text]');
    const id = dialog.querySelector<HTMLInputElement>('[data-clear-livery-id]');
    if (!text || !id) return;
    text.textContent = `Clear the name "${button.dataset.liveryName ?? ''}"? The driver can enter a new one.`;
    id.value = button.dataset.clearLiveryName ?? '';
    // Closing a modal dialog gives focus back to the button that opened it.
    dialog.showModal();
  } else if (target === dialog || target.closest('[data-clear-livery-cancel]')) {
    dialog.close();
  }
}

if (typeof document !== 'undefined') document.addEventListener('click', onClick);

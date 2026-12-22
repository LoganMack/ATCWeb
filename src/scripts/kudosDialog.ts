// Share Kudos dialog, delegated and bound once like reportIncidentDialog.ts; imported by the Kudos shell
// because the dialog renders in a fetched fragment, and by the results shell for "Add details" after a quick
// kudos. Submit stays disabled until Session, Lap, Turn and a car are set (the server re-checks).
function updateKudosSubmit(form: HTMLFormElement) {
  const val = (name: string) =>
    (form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null)?.value.trim() ?? '';
  const anyCar = form.querySelector('input[name="involved_driver_ids"]:checked') !== null;
  const submit = form.querySelector<HTMLButtonElement>('[data-kudos-submit]');
  if (submit) submit.disabled = !(val('session') && val('lap') !== '' && val('turn') && anyCar);
}

/** What "Add details" fills in: the caller's own kudos, its session and cars, and any details it has. */
export interface KudosDetails {
  kudosId: string;
  session: string;
  driverIds: string[];
  lap?: string;
  turn?: string;
  description?: string;
  clipUrl?: string;
}

function setField(form: HTMLFormElement, name: string, value: string) {
  const field = form.elements.namedItem(name) as
    HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null;
  if (field) field.value = value;
}

/** Resets the dialog's form to Share Kudos (or, given details, to editing that kudos) and opens it. */
export function openKudosDialog(details: KudosDetails | null = null): boolean {
  const dialog = document.querySelector<HTMLDialogElement>('dialog[data-kudos-dialog]');
  const form = dialog?.querySelector<HTMLFormElement>('[data-kudos-form]');
  if (!dialog || !form) return false;
  if (dialog.open) return true;
  form.reset();
  // Clear any leftover driver search and re-filter (driverPickerSearch.ts).
  const search = form.querySelector<HTMLInputElement>('[data-driver-search]');
  if (search) {
    search.value = '';
    search.dispatchEvent(new Event('input', { bubbles: true }));
  }
  const intent = form.querySelector<HTMLInputElement>('[data-kudos-intent]');
  const idInput = form.querySelector<HTMLInputElement>('[data-kudos-id-input]');
  const title = dialog.querySelector<HTMLElement>('[data-kudos-dialog-title]');
  const submit = form.querySelector<HTMLButtonElement>('[data-kudos-submit]');
  if (intent) intent.value = details ? 'update-kudos' : 'submit-kudos';
  if (idInput) idInput.value = details?.kudosId ?? '';
  if (title) title.textContent = details ? 'Add Kudos Details' : 'Share Kudos';
  if (submit) submit.textContent = details ? 'Save Kudos' : 'Share Kudos';
  if (details) {
    setField(form, 'session', details.session);
    setField(form, 'lap', details.lap ?? '');
    setField(form, 'turn', details.turn ?? '');
    setField(form, 'description', details.description ?? '');
    setField(form, 'clip_url', details.clipUrl ?? '');
    const ids = new Set(details.driverIds);
    form.querySelectorAll<HTMLInputElement>('input[name="involved_driver_ids"]').forEach((box) => {
      box.checked = ids.has(box.value);
    });
  }
  updateKudosSubmit(form);
  dialog.showModal();
  form.querySelector<HTMLInputElement>(details ? 'input[name="lap"]' : 'select[name="session"]')?.focus();
  return true;
}

/** An "Add details" button's data attributes (data-edit-kudos and friends) as details for the dialog. */
function detailsFrom(el: HTMLElement): KudosDetails | null {
  const kudosId = el.dataset.editKudos ?? '';
  if (!kudosId) return null;
  return {
    kudosId,
    session: el.dataset.kudosSession ?? '',
    driverIds: (el.dataset.kudosDrivers ?? '').split(',').filter(Boolean),
    lap: el.dataset.kudosLap,
    turn: el.dataset.kudosTurn,
    description: el.dataset.kudosDescription,
    clipUrl: el.dataset.kudosClip,
  };
}

// Module-scoped, not a flag on document.body: the client router swaps <body>
// on every navigation, which would re-add these document listeners each time
// (see expandRows.ts's header).
let initialized = false;
function initKudosDialog() {
  if (initialized) return;
  initialized = true;
  document.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    if (target.closest('[data-open-kudos-dialog]')) {
      openKudosDialog();
      return;
    }
    const edit = target.closest<HTMLElement>('[data-edit-kudos]');
    if (edit) {
      openKudosDialog(detailsFrom(edit));
      return;
    }
    if (target.closest('[data-close-kudos-dialog]')) {
      target.closest('dialog')?.close();
      return;
    }
    // Clicking the backdrop (the <dialog> itself, outside its form) closes it.
    if (target instanceof HTMLDialogElement && target.hasAttribute('data-kudos-dialog')) target.close();
  });
  const onFormChange = (e: Event) => {
    const form = (e.target as HTMLElement).closest<HTMLFormElement>('[data-kudos-form]');
    if (form) updateKudosSubmit(form);
  };
  document.addEventListener('input', onFormChange);
  document.addEventListener('change', onFormChange);
}
initKudosDialog();
document.addEventListener('astro:page-load', initKudosDialog);

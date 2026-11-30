/**
 * The public vote form (PollVoteForm.astro; poll voting FR5.3, FR6, W4): driver search boxes, a Clear button on
 * optional Select One and Star Rating questions once something is picked, a driver box with typed text but no
 * pick stopped before sending, the button disabled with "Submitting…" while the vote goes, and focus on the
 * first problem when the page comes back with errors. Imported only by src/pages/polls/[id].astro.
 */
import { PICK_FROM_LIST_MESSAGE, hasUnpickedText, initDriverComboboxes } from './driverCombobox';

type El = HTMLElement;

function hasChoice(section: El): boolean {
  return [...section.querySelectorAll<HTMLInputElement>('input[type="radio"]')].some((i) => i.checked);
}

function syncClear(section: El): void {
  const clear = section.querySelector<HTMLButtonElement>('[data-vote-clear]');
  if (clear) clear.hidden = !hasChoice(section);
}

function showError(section: El, message: string | null): void {
  let line = section.querySelector<HTMLElement>('[data-vote-client-error]');
  if (!message) {
    line?.remove();
    return;
  }
  if (!line) {
    line = document.createElement('p');
    line.className = 'mt-2 text-sm text-brand-pink';
    line.setAttribute('data-vote-client-error', '');
    line.setAttribute('role', 'alert');
    section.append(line);
  }
  line.textContent = message;
}

export function initPollVoteForm(): void {
  const form = document.querySelector<HTMLFormElement>('form[data-poll-vote-form]');
  if (!form || form.dataset.voteInit === 'true') return;
  form.dataset.voteInit = 'true';
  initDriverComboboxes(form);

  const sections = [...form.querySelectorAll<El>('[data-vote-section]')];
  sections.forEach(syncClear);
  form.addEventListener('change', (e) => {
    const section = (e.target as El | null)?.closest<El>('[data-vote-section]');
    if (section) syncClear(section);
  });
  form.addEventListener('click', (e) => {
    const clear = (e.target as El | null)?.closest<HTMLButtonElement>('[data-vote-clear]');
    const section = clear?.closest<El>('[data-vote-section]');
    if (!clear || !section) return;
    section.querySelectorAll<HTMLInputElement>('input[type="radio"]').forEach((i) => (i.checked = false));
    clear.hidden = true;
    section.querySelector<HTMLInputElement>('input[type="radio"]')?.focus();
  });

  const submit = form.querySelector<HTMLButtonElement>('[data-vote-submit]');
  form.addEventListener('submit', (e) => {
    let first: El | null = null;
    for (const box of form.querySelectorAll<El>('[data-driver-combobox]')) {
      const unpicked = hasUnpickedText(box as never);
      const holder = box.closest<El>('[data-vote-section]') ?? box;
      showError(holder, unpicked ? PICK_FROM_LIST_MESSAGE : null);
      if (unpicked && !first) first = box.querySelector<El>('[data-combobox-input]');
    }
    if (first) {
      e.preventDefault();
      first.focus();
      return;
    }
    if (submit) {
      submit.disabled = true;
      submit.textContent = 'Submitting…';
    }
  });

  // Back after errors: move focus to the summary so screen readers hear it, and the first problem is next.
  form.querySelector<El>('[data-vote-error-summary]')?.focus();
}

if (typeof document !== 'undefined') document.addEventListener('astro:page-load', initPollVoteForm);

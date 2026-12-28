/**
 * The lap-chart upload dialog (C8, C9; FR1, FR2, BR1.1-BR1.9) on the results page and Admin › Lap Charts.
 * Each chosen file is parsed in the browser, then all of them are matched in one request; the admin reviews
 * one row per file (session, drivers and laps, "replaces existing", duplicates) and saves. Files save one at
 * a time: the compact record first, then the gzipped original, whose failure leaves the chart saved. The page
 * reloads once something saved.
 */
import { LapChartParseError, parseLapChartText } from '../lib/lapCharts/parse';
import { duplicateTargets, sessionTargetKey } from '../lib/lapCharts/match';
import { LAP_CHART_LIMITS, type LapChartSession, type MatchCandidate, type MatchResult, type ParsedLapChart } from '../lib/lapCharts/types';

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export interface UploadSessionOption {
  key: string;
  label: string;
  hasChart: boolean;
}

export interface Target {
  subsessionId: number;
  session: LapChartSession;
  raceNumber: number;
  hasChart: boolean;
  label: string;
}

export interface UploadRow {
  name: string;
  parsed: ParsedLapChart | null;
  error: string | null;
  options: Target[];
  chosen: string | null;
  include: boolean;
  status: 'ready' | 'saving' | 'saved' | 'failed';
  message: string | null;
}

export function sessionLabel(session: LapChartSession, raceNumber: number): string {
  return session === 'race' ? `Race ${raceNumber}` : session === 'qualifying' ? 'Qualifying' : 'Practice';
}

export function targetKey(t: Pick<Target, 'subsessionId' | 'session' | 'raceNumber'>): string {
  return sessionTargetKey(t.subsessionId, t.session, t.raceNumber);
}

/** "Save 3 lap charts", or a plain Save for none. */
export function saveLabel(count: number): string {
  if (count <= 0) return 'Save lap charts';
  return count === 1 ? 'Save 1 lap chart' : `Save ${count} lap charts`;
}

/** The page's sessions as targets, for the results page's dialog. */
export function roundTargets(subsessionId: number, sessions: UploadSessionOption[]): Target[] {
  return sessions.flatMap((s) => {
    const race = /^race-(\d+)$/.exec(s.key);
    const session: LapChartSession | null = race ? 'race' : s.key === 'practice' || s.key === 'qualifying' ? s.key : null;
    if (!session) return [];
    return [{ subsessionId, session, raceNumber: race ? Number(race[1]) : 0, hasChart: s.hasChart, label: s.label }];
  });
}

/** The match's candidates as targets, for Admin › Lap Charts, where each file names its own round. */
export function candidateTargets(candidates: MatchCandidate[]): Target[] {
  return candidates.map((c) => ({
    subsessionId: c.subsession_id,
    session: c.session,
    raceNumber: c.race_number,
    hasChart: c.has_chart,
    label: `${sessionLabel(c.session, c.race_number)} (${Math.round(c.score * 100)}% match)`,
  }));
}

/** The body of a match request: each file's id and its drivers' finishes; `round` pins them to this round. */
export function buildMatchBody(files: ParsedLapChart[], round: number | null): string {
  return JSON.stringify({
    intent: 'match',
    ...(round !== null ? { round } : {}),
    files: files.map((f) => ({ subsession_id: f.subsessionId, drivers: f.match })),
  });
}

/** The body of a save request for one file and its chosen session. */
export function buildSaveBody(parsed: ParsedLapChart, target: Target): string {
  return JSON.stringify({
    intent: 'save',
    subsession_id: target.subsessionId,
    session: target.session,
    race_number: target.raceNumber,
    source_subsession_id: parsed.subsessionId,
    record: parsed.drivers,
    summaries: parsed.summaries,
  });
}

/** What the status cell says before saving. */
export function rowNote(row: UploadRow, duplicate: boolean, reason: MatchResult['reason'] | undefined): string {
  if (row.error) return row.error;
  if (row.status === 'saved') return row.message ?? 'Saved';
  if (row.status === 'failed') return row.message ?? 'Not saved';
  if (row.status === 'saving') return 'Saving…';
  const parsed = row.parsed!;
  const counts = `${parsed.drivers.length} drivers · ${parsed.lapCount} laps`;
  if (duplicate) return `${counts} · another file has this session`;
  if (!row.chosen) {
    const why =
      reason === 'no-round' ? 'no round with this subsession id' : reason === 'no-results' ? 'this round has no results yet' : 'pick a session';
    return `${counts} · ${why}`;
  }
  const target = row.options.find((t) => targetKey(t) === row.chosen);
  return target?.hasChart ? `${counts} · replaces existing` : counts;
}

async function readFile(file: File): Promise<{ parsed: ParsedLapChart | null; error: string | null }> {
  if (file.size > LAP_CHART_LIMITS.fileBytes) return { parsed: null, error: 'File is over 10 MB' };
  try {
    return { parsed: parseLapChartText(await file.text()), error: null };
  } catch (err) {
    return { parsed: null, error: err instanceof LapChartParseError ? err.message : 'Not an iRacing lap-chart file' };
  }
}

async function gzip(file: Blob): Promise<Blob> {
  const piped = file.stream().pipeThrough(new CompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
  const out = await new Response(piped).blob();
  return new Blob([out], { type: 'application/gzip' });
}

async function postJson(api: string, body: string): Promise<{ ok: boolean; [key: string]: unknown }> {
  const res = await fetch(api, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body,
  });
  const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (!res.ok || !json.ok) throw new Error(json.error ?? `The server answered ${res.status}.`);
  return json as { ok: boolean };
}

interface DialogState {
  dialog: HTMLDialogElement;
  rows: UploadRow[];
  /** The chosen file behind each row, by row index. */
  files: (File | null)[];
  reasons: (MatchResult['reason'] | undefined)[];
  busy: boolean;
  savedAny: boolean;
}

const dialogStates = new WeakMap<HTMLDialogElement, DialogState>();

function stateFor(dialog: HTMLDialogElement): DialogState {
  let state = dialogStates.get(dialog);
  if (!state) {
    state = { dialog, rows: [], files: [], reasons: [], busy: false, savedAny: false };
    dialogStates.set(dialog, state);
  }
  return state;
}

function render(state: DialogState): void {
  const { dialog, rows } = state;
  const body = dialog.querySelector<HTMLElement>('[data-lap-chart-rows]');
  const wrap = dialog.querySelector<HTMLElement>('[data-lap-chart-rows-wrap]');
  const save = dialog.querySelector<HTMLButtonElement>('[data-lap-chart-upload-save]');
  if (!body || !wrap || !save) return;
  wrap.hidden = rows.length === 0;
  const dupes = duplicateTargets(rows.map((r) => (r.include ? r.chosen : null)));
  body.innerHTML = rows
    .map((row, i) => {
      const disabled = row.error !== null || state.busy || row.status === 'saved';
      const options = row.options
        .map((t) => `<option value="${escapeHtml(targetKey(t))}"${targetKey(t) === row.chosen ? ' selected' : ''}>${escapeHtml(t.label)}</option>`)
        .join('');
      const tone =
        row.error || row.status === 'failed' || dupes.has(i)
          ? 'text-brand-pink'
          : row.status === 'saved'
            ? 'text-brand-blue'
            : 'text-white/60';
      return (
        `<tr class="border-t border-white/10" data-row="${i}">` +
        `<td class="py-2 pr-2"><input type="checkbox" data-row-include aria-label="Save ${escapeHtml(row.name)}"${row.include ? ' checked' : ''}${disabled ? ' disabled' : ''}></td>` +
        `<td class="max-w-[12rem] truncate py-2 pr-3" title="${escapeHtml(row.name)}">${escapeHtml(row.name)}</td>` +
        `<td class="py-2 pr-3">${
          row.error
            ? '—'
            : `<select data-row-session aria-label="Session for ${escapeHtml(row.name)}" class="h-8 rounded-md border border-white/15 bg-brand-ink px-2 text-sm text-white"${disabled ? ' disabled' : ''}><option value="">Choose a session</option>${options}</select>`
        }</td>` +
        `<td class="py-2 pr-3 ${tone}" data-row-status>${escapeHtml(rowNote(row, dupes.has(i), state.reasons[i]))}</td>` +
        '</tr>'
      );
    })
    .join('');
  const ready = rows.filter((r) => r.include && r.chosen && !r.error && r.status !== 'saved');
  save.textContent = saveLabel(ready.length);
  save.disabled = state.busy || ready.length === 0 || dupes.size > 0;
}

function note(dialog: HTMLDialogElement, text: string | null): void {
  const el = dialog.querySelector<HTMLElement>('[data-lap-chart-upload-note]');
  if (!el) return;
  el.textContent = text ?? '';
  el.hidden = !text;
}

async function addFiles(state: DialogState, files: File[]): Promise<void> {
  const { dialog } = state;
  if (files.length === 0) return;
  state.busy = true;
  note(dialog, 'Reading files…');
  const read = await Promise.all(files.map(readFile));
  const parsedFiles = read.flatMap((r) => (r.parsed ? [r.parsed] : []));
  const mode = dialog.dataset.mode;
  const round = mode === 'round' ? Number(dialog.dataset.subsessionId) : null;
  let results: MatchResult[] = [];
  if (parsedFiles.length > 0) {
    note(dialog, 'Matching files to sessions…');
    try {
      const answer = await postJson(dialog.dataset.api ?? '', buildMatchBody(parsedFiles, round));
      results = (answer.results as MatchResult[]) ?? [];
    } catch (err) {
      note(dialog, err instanceof Error ? err.message : "Couldn't check these files — try again.");
    }
  }
  const sessions = JSON.parse(dialog.querySelector('[data-lap-chart-sessions]')?.textContent || '[]') as UploadSessionOption[];
  let matchIndex = 0;
  read.forEach((r, i) => {
    const file = files[i];
    if (!r.parsed) {
      state.rows.push({ name: file.name, parsed: null, error: r.error, options: [], chosen: null, include: false, status: 'ready', message: null });
      state.files.push(null);
      state.reasons.push(undefined);
      return;
    }
    const result = results[matchIndex++];
    const options = round !== null ? roundTargets(round, sessions) : candidateTargets(result?.candidates ?? []);
    const best = result?.best;
    const chosen = best ? targetKey({ subsessionId: best.subsession_id, session: best.session, raceNumber: best.race_number }) : null;
    state.rows.push({ name: file.name, parsed: r.parsed, error: null, options, chosen, include: chosen !== null, status: 'ready', message: null });
    state.files.push(file);
    state.reasons.push(result?.reason);
  });
  state.busy = false;
  if (results.length > 0 || parsedFiles.length === 0) note(dialog, null);
  render(state);
}

async function saveAll(state: DialogState): Promise<void> {
  const { dialog } = state;
  const api = dialog.dataset.api ?? '';
  state.busy = true;
  render(state);
  for (const [index, row] of state.rows.entries()) {
    if (!row.include || !row.chosen || !row.parsed || row.status === 'saved') continue;
    const target = row.options.find((t) => targetKey(t) === row.chosen);
    if (!target) continue;
    row.status = 'saving';
    render(state);
    try {
      const saved = await postJson(api, buildSaveBody(row.parsed, target));
      row.status = 'saved';
      row.message = `Saved as ${target.label.replace(/ \(\d+% match\)$/, '')}`;
      state.savedAny = true;
      const file = state.files[index];
      if (file) {
        try {
          const form = new FormData();
          form.set('intent', 'original');
          form.set('subsession_id', String(target.subsessionId));
          form.set('session', target.session);
          form.set('race_number', String(target.raceNumber));
          form.set('version', String(saved.version));
          form.set('file', await gzip(file), `${row.name}.gz`);
          const res = await fetch(api, { method: 'POST', body: form, headers: { Accept: 'application/json' } });
          const answer = (await res.json().catch(() => ({}))) as { ok?: boolean };
          if (!res.ok || !answer.ok) throw new Error('original');
        } catch {
          row.message += ' (the original file was not kept)';
        }
      }
    } catch (err) {
      row.status = 'failed';
      row.message = err instanceof Error ? err.message : 'Not saved';
    }
    render(state);
  }
  state.busy = false;
  render(state);
  if (state.savedAny && state.rows.every((r) => r.status !== 'failed')) {
    note(dialog, 'Saved. Reloading…');
    window.location.reload();
  } else if (state.savedAny) {
    note(dialog, 'Some files were not saved. Fix them or close to see the saved charts.');
  }
}

function reset(state: DialogState): void {
  state.rows = [];
  state.files = [];
  state.reasons = [];
  note(state.dialog, null);
  render(state);
}

/** Closing after a save reloads the page (the close listener below); otherwise the dialog starts empty. */
function close(state: DialogState): void {
  state.dialog.close();
  if (!state.savedAny) reset(state);
}

let bound = false;

export function initLapChartUpload(): void {
  if (bound) return;
  bound = true;

  document.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    if (target.closest('[data-open-lap-chart-upload]')) {
      document.querySelector<HTMLDialogElement>('dialog[data-lap-chart-upload]')?.showModal();
      return;
    }
    const dialog = target.closest<HTMLDialogElement>('dialog[data-lap-chart-upload]');
    if (!dialog) return;
    const state = stateFor(dialog);
    if (target.closest('[data-lap-chart-upload-cancel], [data-lap-chart-upload-close]')) {
      if (!state.busy) close(state);
      return;
    }
    if (target.closest('[data-lap-chart-upload-save]') && !state.busy) void saveAll(state);
  });

  document.addEventListener('change', (e) => {
    const target = e.target as HTMLElement;
    const dialog = target.closest?.<HTMLDialogElement>('dialog[data-lap-chart-upload]');
    if (!dialog) return;
    const state = stateFor(dialog);
    if (target.matches('[data-lap-chart-files]')) {
      const input = target as HTMLInputElement;
      void addFiles(state, Array.from(input.files ?? []));
      input.value = '';
      return;
    }
    const index = Number(target.closest<HTMLElement>('[data-row]')?.dataset.row);
    const row = state.rows[index];
    if (!row) return;
    if (target.matches('[data-row-include]')) row.include = (target as HTMLInputElement).checked;
    if (target.matches('[data-row-session]')) {
      row.chosen = (target as HTMLSelectElement).value || null;
      if (row.chosen) row.include = true;
    }
    render(state);
  });

  document.addEventListener('dragover', (e) => {
    if ((e.target as HTMLElement).closest?.('[data-lap-chart-drop]')) e.preventDefault();
  });
  document.addEventListener('drop', (e) => {
    const drop = (e.target as HTMLElement).closest?.('[data-lap-chart-drop]');
    if (!drop) return;
    e.preventDefault();
    // A drop zone outside the dialog (Admin › Lap Charts) opens it with the dropped files.
    const dialog =
      drop.closest<HTMLDialogElement>('dialog[data-lap-chart-upload]') ??
      document.querySelector<HTMLDialogElement>('dialog[data-lap-chart-upload]');
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    void addFiles(stateFor(dialog), Array.from(e.dataTransfer?.files ?? []));
  });

  // Escape closes the dialog without the reload a saved chart needs; catch it here.
  document.addEventListener(
    'close',
    (e) => {
      const dialog = e.target as HTMLElement;
      if (dialog instanceof HTMLDialogElement && dialog.matches('[data-lap-chart-upload]') && stateFor(dialog).savedAny) {
        window.location.reload();
      }
    },
    true,
  );
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  initLapChartUpload();
  document.addEventListener('astro:page-load', initLapChartUpload);
}

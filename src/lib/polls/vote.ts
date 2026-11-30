/**
 * The public vote form (FR6, BR4.1-BR4.4), read once on the server into cast_poll_vote's answers. The database
 * repeats every rule; these checks give each question its own message and keep the voter's picks on errors.
 * Fields: `q_<section id>` holds a Select One option, the Select Many options, the Driver Select id or the
 * Plain Text; a Star Rating has `q_<section id>_<option id>` per option (1-5); "Which driver are you?" is
 * `verify_driver`.
 */
import type { Poll, PollSection, VoteAnswer } from './types';

type FormLike = { get(name: string): FormDataEntryValue | null; getAll(name: string): FormDataEntryValue[] };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const VOTE_REQUIRED_MESSAGE = 'Answer this question to submit.';
export const VOTE_VERIFY_REQUIRED_MESSAGE = 'Pick which driver you are.';
export const VOTE_STARS_REQUIRED_MESSAGE = 'Rate every option.';
export const VOTE_INVALID_MESSAGE = 'This answer is not valid. Choose again.';

export function voteFieldName(sectionId: string, optionId?: string): string {
  return optionId ? `q_${sectionId}_${optionId}` : `q_${sectionId}`;
}

export interface VoteForm {
  answers: Record<string, VoteAnswer>;
  /** The "Which driver are you?" pick, or null. */
  driverId: string | null;
  /** Message per section id; empty when the form can be sent. */
  errors: Record<string, string>;
}

function text(value: FormDataEntryValue | null): string {
  return typeof value === 'string' ? value : '';
}

/** Characters as the database's char_length counts them. */
function charLength(value: string): number {
  return [...value].length;
}

function readSection(data: FormLike, section: PollSection): { value: VoteAnswer | null; error: string | null } {
  const name = voteFieldName(section.id);
  const optionIds = new Set(section.options.map((o) => o.id));
  const required = section.is_required;
  const blank = { value: null, error: required ? VOTE_REQUIRED_MESSAGE : null };

  switch (section.answer_type) {
    case 'single': {
      const picked = text(data.get(name)).trim();
      if (!picked) return blank;
      return optionIds.has(picked) ? { value: picked, error: null } : { value: null, error: VOTE_INVALID_MESSAGE };
    }
    case 'multiple': {
      const picked = [...new Set(data.getAll(name).map((v) => text(v).trim()).filter(Boolean))];
      if (picked.length === 0) return blank;
      return picked.every((id) => optionIds.has(id))
        ? { value: picked, error: null }
        : { value: null, error: VOTE_INVALID_MESSAGE };
    }
    case 'stars': {
      const ratings: Record<string, number> = {};
      for (const option of section.options) {
        const raw = text(data.get(voteFieldName(section.id, option.id))).trim();
        if (!raw) continue;
        if (!/^[1-5]$/.test(raw)) return { value: null, error: VOTE_INVALID_MESSAGE };
        ratings[option.id] = Number(raw);
      }
      const rated = Object.keys(ratings).length;
      if (rated === 0) return blank;
      if (required && rated < section.options.length) return { value: ratings, error: VOTE_STARS_REQUIRED_MESSAGE };
      return { value: ratings, error: null };
    }
    case 'driver': {
      const picked = text(data.get(name)).trim();
      if (!picked) return blank;
      return UUID_PATTERN.test(picked) ? { value: picked, error: null } : { value: null, error: VOTE_INVALID_MESSAGE };
    }
    case 'text': {
      const typed = text(data.get(name)).trim();
      if (!typed) return blank;
      const max = section.text_max_length ?? 500;
      return charLength(typed) > max
        ? { value: typed, error: `Keep your answer to ${max} characters.` }
        : { value: typed, error: null };
    }
    default:
      return { value: null, error: null };
  }
}

/** Reads the vote form into cast_poll_vote's answers, with a message for each question that needs one. */
export function readVoteForm(data: FormLike, poll: Pick<Poll, 'sections'>): VoteForm {
  const answers: Record<string, VoteAnswer> = {};
  const errors: Record<string, string> = {};
  for (const section of poll.sections) {
    const { value, error } = readSection(data, section);
    if (value !== null) answers[section.id] = value;
    if (error) errors[section.id] = error;
  }
  const driver = text(data.get('verify_driver')).trim();
  return { answers, driverId: UUID_PATTERN.test(driver) ? driver : null, errors };
}

/** The section id a database code's 1-based question number (`missing:section.2` is 2) points at. */
export function sectionIdForCode(poll: Pick<Poll, 'sections'>, n: number | null): string | null {
  if (n === null) return null;
  return poll.sections[n - 1]?.id ?? null;
}

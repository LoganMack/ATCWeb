/**
 * Reading the public vote form (src/lib/polls/vote.ts; poll voting FR6, BR4.1-BR4.4): one answer per question
 * type, Required checks with their own messages, only known options, and the "Which driver are you?" pick.
 */
import { describe, expect, it } from 'vitest';
import {
  VOTE_INVALID_MESSAGE,
  VOTE_REQUIRED_MESSAGE,
  VOTE_STARS_REQUIRED_MESSAGE,
  readVoteForm,
  sectionIdForCode,
  voteFieldName,
} from '../../src/lib/polls/vote';
import type { AnswerType, PollSection } from '../../src/lib/polls/types';

const id = (n: number) => `11111111-2222-4333-8444-${String(n).padStart(12, '0')}`;
const DRIVER = '99999999-0000-4000-8000-000000000001';

function section(n: number, answer_type: AnswerType, options: number[] = [], extra: Partial<PollSection> = {}): PollSection {
  return {
    id: id(n),
    name: `Q${n}`,
    answer_type,
    text_max_length: answer_type === 'text' ? 10 : null,
    is_required: true,
    position: n,
    options: options.map((o, i) => ({ id: id(o), name: `O${o}`, image_path: null, layout_id: null, position: i })),
    ...extra,
  };
}

const PICK = section(1, 'single', [101, 102]);
const MANY = section(2, 'multiple', [201, 202, 203]);
const RATE = section(3, 'stars', [301, 302]);
const RIVAL = section(4, 'driver');
const WHY = section(5, 'text');
const poll = { sections: [PICK, MANY, RATE, RIVAL, WHY] };

function form(entries: [string, string][]): FormData {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
}

const full: [string, string][] = [
  [voteFieldName(PICK.id), id(102)],
  [voteFieldName(MANY.id), id(201)],
  [voteFieldName(MANY.id), id(203)],
  [voteFieldName(RATE.id, id(301)), '5'],
  [voteFieldName(RATE.id, id(302)), '1'],
  [voteFieldName(RIVAL.id), DRIVER],
  [voteFieldName(WHY.id), '  Fast  '],
];

describe('readVoteForm', () => {
  it('reads one answer of each type into the payload shape', () => {
    const { answers, errors, driverId } = readVoteForm(form(full), poll);
    expect(errors).toEqual({});
    expect(driverId).toBeNull();
    expect(answers).toEqual({
      [PICK.id]: id(102),
      [MANY.id]: [id(201), id(203)],
      [RATE.id]: { [id(301)]: 5, [id(302)]: 1 },
      [RIVAL.id]: DRIVER,
      [WHY.id]: 'Fast',
    });
  });

  it('names each unanswered Required question, and leaves optional ones out (BR4.1)', () => {
    const optional = { sections: poll.sections.map((s) => ({ ...s, is_required: s.id === PICK.id })) };
    expect(readVoteForm(form([]), optional)).toEqual({
      answers: {},
      driverId: null,
      errors: { [PICK.id]: VOTE_REQUIRED_MESSAGE },
    });
    const { errors } = readVoteForm(form([]), poll);
    expect(Object.keys(errors)).toEqual(poll.sections.map((s) => s.id));
    expect(errors[RATE.id]).toBe(VOTE_REQUIRED_MESSAGE);
  });

  it('wants every option rated when a Star Rating is Required, and keeps the stars given (BR4.2)', () => {
    const partly = form([[voteFieldName(RATE.id, id(301)), '4']]);
    const required = readVoteForm(partly, { sections: [RATE] });
    expect(required.errors).toEqual({ [RATE.id]: VOTE_STARS_REQUIRED_MESSAGE });
    expect(required.answers).toEqual({ [RATE.id]: { [id(301)]: 4 } });
    const optional = readVoteForm(partly, { sections: [{ ...RATE, is_required: false }] });
    expect(optional.errors).toEqual({});
  });

  it('refuses options from another question, bad star values and a driver that is not an id', () => {
    const { errors } = readVoteForm(
      form([
        [voteFieldName(PICK.id), id(201)],
        [voteFieldName(MANY.id), id(201)],
        [voteFieldName(MANY.id), id(101)],
        [voteFieldName(RATE.id, id(301)), '6'],
        [voteFieldName(RIVAL.id), 'Max'],
        [voteFieldName(WHY.id), 'ok'],
      ]),
      poll,
    );
    expect(errors).toEqual({
      [PICK.id]: VOTE_INVALID_MESSAGE,
      [MANY.id]: VOTE_INVALID_MESSAGE,
      [RATE.id]: VOTE_INVALID_MESSAGE,
      [RIVAL.id]: VOTE_INVALID_MESSAGE,
    });
  });

  it('counts text in characters against the question’s max length and keeps what was typed', () => {
    const long = readVoteForm(form([[voteFieldName(WHY.id), 'x'.repeat(11)]]), { sections: [WHY] });
    expect(long.errors).toEqual({ [WHY.id]: 'Keep your answer to 10 characters.' });
    expect(long.answers[WHY.id]).toBe('x'.repeat(11));
    const flags = readVoteForm(form([[voteFieldName(WHY.id), '\u{1F3C1}'.repeat(10)]]), { sections: [WHY] });
    expect(flags.errors).toEqual({});
  });

  it('collapses a repeated Select Many option and ignores whitespace-only text', () => {
    const { answers, errors } = readVoteForm(
      form([
        [voteFieldName(MANY.id), id(202)],
        [voteFieldName(MANY.id), id(202)],
        [voteFieldName(WHY.id), '   '],
      ]),
      { sections: [MANY, { ...WHY, is_required: false }] },
    );
    expect(errors).toEqual({});
    expect(answers).toEqual({ [MANY.id]: [id(202)] });
  });

  it('reads the "Which driver are you?" pick only when it is an id', () => {
    expect(readVoteForm(form([...full, ['verify_driver', DRIVER]]), poll).driverId).toBe(DRIVER);
    expect(readVoteForm(form([...full, ['verify_driver', 'me']]), poll).driverId).toBeNull();
  });
});

describe('sectionIdForCode', () => {
  it('maps a 1-based question number to its section id', () => {
    expect(sectionIdForCode(poll, 2)).toBe(MANY.id);
    expect(sectionIdForCode(poll, 9)).toBeNull();
    expect(sectionIdForCode(poll, null)).toBeNull();
  });
});

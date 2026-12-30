/**
 * What the public poll page shows around the vote form (poll voting FR4, FR6, BR3.6): a driver's label, the
 * summary of a stored response, and which of the page's states applies. Pure, so the page stays a thin controller.
 */
import { withCarNumber } from '../carNumber';
import type { DriverChoice, MyPollResponse, Poll, PollDisplayStatus, VoteAnswer } from './types';

/** "#7 Max Racer", or the name alone when the driver has no number. */
export function driverLabel(driver: Pick<DriverChoice, 'number' | 'number_text' | 'name'>): string {
  return withCarNumber({ car_number: driver.number, car_number_text: driver.number_text }, driver.name);
}

function isDriverChoice(value: VoteAnswer | undefined): value is DriverChoice {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && 'id' in value && 'name' in value;
}

/** A Driver Select answer's id, whether it came from the form (an id) or from the database (a DriverChoice). */
export function driverAnswerId(value: VoteAnswer | undefined): string {
  if (typeof value === 'string') return value;
  return isDriverChoice(value) ? String(value.id) : '';
}

/**
 * After a failed vote the form posts each Driver Select answer back as a bare id. Where that id is the voter's
 * stored answer, put the stored driver back, so it is still offered even if it has left the list since (BR4.5).
 */
export function keepStoredDriverAnswers(
  poll: Pick<Poll, 'sections'>,
  values: Record<string, VoteAnswer>,
  stored: Record<string, VoteAnswer> | null | undefined,
): Record<string, VoteAnswer> {
  if (!stored) return values;
  const kept = { ...values };
  for (const section of poll.sections) {
    if (section.answer_type !== 'driver') continue;
    const posted = kept[section.id];
    const saved = stored[section.id];
    if (typeof posted === 'string' && isDriverChoice(saved) && posted === String(saved.id)) kept[section.id] = saved;
  }
  return kept;
}

export interface SummaryItem {
  sectionId: string;
  name: string;
  lines: string[];
}

/** One entry per question with the answer as text; a question left empty reads "No answer". */
export function responseSummary(poll: Pick<Poll, 'sections'>, answers: Record<string, VoteAnswer>): SummaryItem[] {
  return poll.sections.map((section) => {
    const value = answers[section.id];
    const optionName = (id: string) => section.options.find((o) => o.id === id)?.name ?? 'Removed option';
    let lines: string[] = [];
    if (section.answer_type === 'single' && typeof value === 'string') lines = [optionName(value)];
    else if (section.answer_type === 'multiple' && Array.isArray(value)) lines = value.map(optionName);
    else if (section.answer_type === 'stars' && value && typeof value === 'object' && !Array.isArray(value)) {
      const stars = value as Record<string, number>;
      lines = section.options
        .filter((o) => typeof stars[o.id] === 'number')
        .map((o) => `${o.name}: ${stars[o.id]} of 5 stars`);
    } else if (section.answer_type === 'driver' && isDriverChoice(value)) lines = [driverLabel(value)];
    else if (section.answer_type === 'text' && typeof value === 'string') lines = [value];
    return { sectionId: section.id, name: section.name, lines: lines.length > 0 ? lines : ['No answer'] };
  });
}

/**
 * Which body the page draws (W3): `hidden` for a scheduled poll (only full admins reach it), the summary when
 * the viewer has a response and is not changing it, the closed note for a closed poll without one, else the form.
 */
export type PollPageMode = 'scheduled' | 'summary' | 'closed' | 'form';

export function pollPageMode(
  status: PollDisplayStatus,
  response: MyPollResponse | null,
  changing: boolean,
  failedVote: boolean,
): PollPageMode {
  if (status === 'scheduled' || status === 'draft') return 'scheduled';
  if (status === 'closed') return response ? 'summary' : 'closed';
  if (failedVote) return 'form';
  return response && !changing ? 'summary' : 'form';
}

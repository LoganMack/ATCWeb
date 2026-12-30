/**
 * Polls (U2): the stored shapes (20261115120001_polls.sql, 20261118120000_records_text_polls.sql,
 * 20261130120000_poll_voting.sql) and the shape the shared renderer draws.
 */

export type AnswerType = 'single' | 'multiple' | 'stars' | 'driver' | 'text';

/** In the order the editor's Type dropdown lists them (FR2.1). */
export const ANSWER_TYPES: readonly AnswerType[] = ['single', 'multiple', 'stars', 'driver', 'text'];

/** The editor's names for the answer types (FR2.1). */
export const ANSWER_TYPE_LABELS: Record<AnswerType, string> = {
  single: 'Select One',
  multiple: 'Select Many',
  stars: 'Star Rating',
  driver: 'Driver Select',
  text: 'Plain Text',
};

export function isAnswerType(value: unknown): value is AnswerType {
  return typeof value === 'string' && (ANSWER_TYPES as readonly string[]).includes(value);
}

/** Driver Select and Plain Text take no options (BR2.1, BR5.2). */
export function takesOptions(type: AnswerType): boolean {
  return type !== 'driver' && type !== 'text';
}

/** A Text question's answer length: 1 to 500 characters, 200 when the admin picks Text (BR5.1). */
export const TEXT_MAX_LENGTH_MIN = 1;
export const TEXT_MAX_LENGTH_MAX = 500;
export const TEXT_MAX_LENGTH_DEFAULT = 200;

export type PollStatus = 'draft' | 'posted';

/**
 * Only draft and posted are stored. Scheduled is a posted poll before its open time (BR7.1), Closed one whose
 * closing time has been reached (BR3.4); Posted is open for votes.
 */
export type PollDisplayStatus = 'draft' | 'scheduled' | 'posted' | 'closed';

export interface PollOption {
  id: string;
  name: string;
  image_path: string | null;
  /** A Circuits pick (BR6.3); its image is the layout's own. Null for a Text option or a deleted layout. */
  layout_id: string | null;
  position: number;
}

export interface PollSection {
  id: string;
  name: string;
  answer_type: AnswerType;
  /** Set exactly when answer_type is text (BR5.1). */
  text_max_length: number | null;
  /** A Required section must be answered to vote (BR4.1). */
  is_required: boolean;
  position: number;
  options: PollOption[];
}

export interface Poll {
  id: string;
  title: string;
  description: string | null;
  /** Voting Open Time; needed to post (BR1.2). */
  opens_at: string | null;
  closes_at: string | null;
  /** Retired: always saved false by this change (BR1.6). */
  is_schedule_vote: boolean;
  /** Driver Verification Required (BR3.2). */
  driver_verification: boolean;
  status: PollStatus;
  posted_at: string | null;
  first_posted_at: string | null;
  created_at: string;
  /** Sent back unchanged with a save, so a stale editor is refused (BR5.5). Never parsed into a Date. */
  updated_at: string;
  sections: PollSection[];
}

/** What pollViewHtml draws: the public page and the editor's preview build the same shape (FR1.8). */
export interface PollView {
  title: string;
  description: string | null;
  sections: {
    name: string;
    answerType: AnswerType;
    /** Shown as "Required" beside the name when true. */
    isRequired?: boolean;
    /** A Text question's maxlength; absent or null for the other types. */
    maxLength?: number | null;
    options: { name: string; imageUrl: string | null }[];
  }[];
}

/** One entry of the editor's Circuits dropdown (BR6.2). */
export interface LayoutChoice {
  id: string;
  label: string;
  imageUrl: string | null;
}

/** A driver in a Driver Select list or the "Which driver are you?" list (BR5.4): no other fields. */
export interface DriverChoice {
  id: string;
  number: number | null;
  /** The number as typed. */
  number_text?: string | null;
  name: string;
}

/**
 * One section's answer as cast_poll_vote takes it and my_poll_response returns it: Select One an option id,
 * Select Many option ids, Star Rating {optionId: 1-5}, Driver Select a driver id (a DriverChoice when read
 * back), Plain Text the text.
 */
export type VoteAnswer = string | string[] | Record<string, number> | DriverChoice;

/** The caller's own response (my_poll_response). */
export interface MyPollResponse {
  response_id: string;
  updated_at: string;
  driver_source: 'account' | 'claim' | null;
  driver: DriverChoice | null;
  answers: Record<string, VoteAnswer>;
}

/** The homepage card (poll_card, BR7.2). */
export interface PollCard {
  id: string;
  title: string;
  description: string | null;
  closes_at: string | null;
}

/** Full admins' results (poll_results, BR5.2, BR5.5). */
export interface PollResults {
  total: number;
  driver_verification: boolean;
  sections: {
    id: string;
    name: string;
    answer_type: AnswerType;
    is_required: boolean;
    answered: number;
    options: { id: string; name: string; count: number; average: number | null; stars: number[] | null }[];
    drivers: (DriverChoice & { count: number })[] | null;
  }[];
  responses: {
    id: string;
    created_at: string;
    updated_at: string;
    driver_source: 'account' | 'claim' | null;
    driver: DriverChoice | null;
    answers: Record<string, string>;
  }[];
}

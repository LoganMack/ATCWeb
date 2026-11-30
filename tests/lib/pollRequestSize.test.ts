/**
 * The poll save size limit (src/lib/polls/requestSize.ts; polls BR4.1): the server refuses a missing or
 * oversized Content-Length before parsing, and the editor refuses images that would not fit.
 */
import { describe, expect, it } from 'vitest';
import {
  POLL_SAVE_MAX_BYTES,
  POLL_SAVE_TEXT_ALLOWANCE,
  VOTE_BODY_MAX_BYTES,
  formatMegabytes,
  pollImagesBudgetMessage,
  pollSaveSizeError,
  readCappedFormData,
} from '../../src/lib/polls/requestSize';

describe('pollSaveSizeError', () => {
  it('lets a body at or under the limit through', () => {
    expect(POLL_SAVE_MAX_BYTES).toBe(8 * 1024 * 1024);
    expect(pollSaveSizeError('0')).toBeNull();
    expect(pollSaveSizeError(String(POLL_SAVE_MAX_BYTES))).toBeNull();
    expect(pollSaveSizeError(' 1024 ')).toBeNull();
  });

  it('refuses a body over the limit with its size and the limit', () => {
    const err = pollSaveSizeError(String(30 * 1024 * 1024))!;
    expect(err.field).toBe('form');
    expect(err.message).toContain('30.0 MB');
    expect(err.message).toContain('8.0 MB limit');
    expect(pollSaveSizeError(String(POLL_SAVE_MAX_BYTES + 1))).not.toBeNull();
  });

  it('refuses a missing or malformed length', () => {
    for (const value of [null, '', 'abc', '-5', '1e9', '12.5']) {
      expect(pollSaveSizeError(value)?.message, String(value)).toContain('size was not sent');
    }
  });
});

describe('pollImagesBudgetMessage', () => {
  const budget = POLL_SAVE_MAX_BYTES - POLL_SAVE_TEXT_ALLOWANCE;

  it('accepts images up to the limit less the room kept for text', () => {
    expect(pollImagesBudgetMessage(0)).toBeNull();
    expect(pollImagesBudgetMessage(budget)).toBeNull();
  });

  it('explains how to split a save that is too large', () => {
    const message = pollImagesBudgetMessage(budget + 1)!;
    expect(message).toContain(formatMegabytes(budget));
    expect(message).toContain('second save');
  });
});

describe('readCappedFormData (the vote page, BR4.3)', () => {
  const FORM = 'application/x-www-form-urlencoded';

  /** A POST whose body streams in chunks with no Content-Length, as a chunked upload does. */
  function chunked(text: string, chunkSize = 1024): Request {
    const bytes = new TextEncoder().encode(text);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < bytes.length; i += chunkSize) controller.enqueue(bytes.slice(i, i + chunkSize));
        controller.close();
      },
    });
    return new Request('https://example.test/polls/1', {
      method: 'POST',
      headers: { 'content-type': FORM },
      body: stream,
      duplex: 'half',
    } as RequestInit);
  }

  it('reads a small form, with or without a length', async () => {
    const plain = new Request('https://example.test/polls/1', {
      method: 'POST',
      headers: { 'content-type': FORM },
      body: 'intent=vote&a=1',
    });
    expect((await readCappedFormData(plain, VOTE_BODY_MAX_BYTES))?.get('intent')).toBe('vote');
    const streamed = await readCappedFormData(chunked('intent=vote&b=2'), VOTE_BODY_MAX_BYTES);
    expect(streamed?.get('b')).toBe('2');
  });

  it('refuses a chunked body over the cap without a length', async () => {
    const req = chunked(`intent=vote&t=${'a'.repeat(VOTE_BODY_MAX_BYTES)}`);
    expect(req.headers.get('content-length')).toBeNull();
    expect(await readCappedFormData(req, VOTE_BODY_MAX_BYTES)).toBeNull();
  });

  it('refuses a declared length over the cap unread', async () => {
    const req = new Request('https://example.test/polls/1', {
      method: 'POST',
      headers: { 'content-type': FORM, 'content-length': String(VOTE_BODY_MAX_BYTES + 1) },
      body: 'intent=vote',
    });
    expect(await readCappedFormData(req, VOTE_BODY_MAX_BYTES)).toBeNull();
    expect(req.bodyUsed).toBe(false);
  });

  it('accepts a body of exactly the cap', async () => {
    const text = `t=${'a'.repeat(100 - 2)}`;
    expect((await readCappedFormData(chunked(text, 7), 100))?.get('t')).toHaveLength(98);
  });
});

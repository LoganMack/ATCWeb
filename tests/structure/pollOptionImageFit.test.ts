/**
 * Poll option images scale to fit their box instead of being cropped (poll editor fixes FR3.2): the voting
 * form, the editor's option rows and its image popup use `object-contain`, never `object-cover`.
 */
import { describe, expect, it } from 'vitest';

const SRC = import.meta.glob(['/src/components/PollVoteForm.astro', '/src/scripts/pollEditor.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const VOTE_FORM = SRC['/src/components/PollVoteForm.astro'];
const EDITOR = SRC['/src/scripts/pollEditor.ts'];

describe('poll option image fit (FR3.2)', () => {
  it('reads both files', () => {
    expect(VOTE_FORM).toBeDefined();
    expect(EDITOR).toBeDefined();
  });

  it('fits every option image in the voting form', () => {
    const images = VOTE_FORM.match(/<img\b[^>]*>/g) ?? [];
    expect(images.length).toBeGreaterThanOrEqual(2);
    for (const img of images) {
      expect(img).toContain('object-contain');
      expect(img).not.toContain('object-cover');
    }
  });

  it('uses no object-cover in the poll editor', () => {
    expect(EDITOR).not.toContain('object-cover');
    expect(EDITOR).toContain("class: 'h-16 w-16 rounded-md object-contain'");
  });
});

/**
 * The polls screens (polls S1-S4; BR3.3, BR5.1, FR1.8): the tool is a Staff-restricted area with full-Admin
 * pages and a dashboard card, the editor script loads only on the editor pages, the shared view renders no
 * submit control, and the public page reads through getPostedPoll.
 */
import { describe, expect, it } from 'vitest';
import { adminToolsFor, isStaffRestrictedPath, STAFF_RESTRICTED_PREFIXES } from '../../src/lib/auth';

const raw = (files: Record<string, unknown>) => files as Record<string, string>;
const SRC = raw(import.meta.glob('/src/**/*.{astro,ts}', { query: '?raw', import: 'default', eager: true }));

const LIST = SRC['/src/pages/admin/polls/index.astro'];
const NEW = SRC['/src/pages/admin/polls/new.astro'];
const EDIT = SRC['/src/pages/admin/polls/[id].astro'];
const PUBLIC = SRC['/src/pages/polls/[id].astro'];
const DASHBOARD = SRC['/src/pages/admin/fragment.astro'];
const VIEW = SRC['/src/lib/polls/view.ts'];

describe('Staff and the Polls tool (BR5.1)', () => {
  it('makes /admin/polls and everything under it a Staff-restricted path', () => {
    expect(STAFF_RESTRICTED_PREFIXES).toContain('/admin/polls');
    expect(isStaffRestrictedPath('/admin/polls')).toBe(true);
    expect(isStaffRestrictedPath('/admin/polls/new')).toBe(true);
    expect(isStaffRestrictedPath('/Admin/Polls/%61bc')).toBe(true);
    expect(isStaffRestrictedPath('/polls/abc')).toBe(false);
  });

  it('guards every admin poll page with requireFullAdmin', () => {
    for (const page of [LIST, NEW, EDIT]) {
      expect(page).toMatch(
        /const admin = requireFullAdmin\(Astro\);\s*if \(admin instanceof Response\) return admin;/,
      );
      expect(page).not.toMatch(/\brequireAdmin\(/);
    }
  });

  it('writes only through src/lib and logs every write', () => {
    for (const page of [LIST, NEW, EDIT]) {
      expect(page).not.toMatch(/fetch\(|\/rest\/v1|\/storage\/v1/);
      expect(page.match(/await Astro\.request\.formData\(\)/g)).toHaveLength(1);
      expect(page).toMatch(/name="intent"|String\(data\.get\('intent'\)/);
      expect(page).toContain('await logActivity(');
      expect(page).toContain("entity_type: 'poll'");
    }
    expect(LIST).toContain(
      "data-confirm={`${p.status === 'posted' ? 'Unpost' : 'Post'} the poll \"${p.title}\"?`}",
    );
    expect(LIST).toContain('data-confirm={`Delete the poll "${p.title}" with its images?');
  });
});

describe('the Admin Tools card (S1)', () => {
  it('lists Polls with a draft count and an icon, hidden from Staff', () => {
    const tools = DASHBOARD.slice(DASHBOARD.indexOf('const allTools'), DASHBOARD.indexOf('const tools ='));
    expect(tools).toContain("{ href: '/admin/polls', label: 'Polls', detail: `${pollDraftCount} draft");
    expect(DASHBOARD).toMatch(/\n {2}Polls: \['M3 13\.125/);
    expect(DASHBOARD).toMatch(/isFullAdmin\(admin\.profile\)\s*\?\s*countDraftPolls\(/);
    const cards = [
      { href: '/admin/polls', label: 'Polls' },
      { href: '/admin/news', label: 'News' },
    ];
    expect(adminToolsFor(cards, { role: 'staff' }).map((c) => c.label)).toEqual(['News']);
    expect(adminToolsFor(cards, { role: 'admin' }).map((c) => c.label)).toEqual(['Polls', 'News']);
  });
});

describe('the editor script (S3)', () => {
  it('is imported by the two editor pages and nothing else', () => {
    const importers = Object.keys(SRC).filter((path) =>
      /import ['"](?:\.\.\/)+scripts\/pollEditor['"]/.test(SRC[path]),
    );
    expect(importers.sort()).toEqual([
      '/src/pages/admin/polls/[id].astro',
      '/src/pages/admin/polls/new.astro',
    ]);
    for (const page of [NEW, EDIT]) expect(page).toContain('<PollEditor ');
  });

  it('posts one multipart form that the client router leaves alone', () => {
    const editor = SRC['/src/components/PollEditor.astro'];
    expect(editor).toMatch(
      /<form\s[^>]*method="POST"[^>]*data-astro-reload[^>]*enctype="multipart\/form-data"/,
    );
    expect(editor).toContain('name="updated_at"');
    expect(editor).toContain('name="structure"');
    for (const button of editor.match(/<button[^>]*>/g) ?? []) expect(button).toMatch(/class="btn btn-/);
    expect(editor).toContain('data-poll-size-message');
  });

  it('refuses an oversized save before parsing the body', () => {
    for (const page of [NEW, EDIT]) {
      const check = page.indexOf("pollSaveSizeError(Astro.request.headers.get('content-length'))");
      expect(check).toBeGreaterThan(-1);
      expect(check).toBeLessThan(page.indexOf('await Astro.request.formData()'));
      expect(page).toMatch(
        /Astro\.request\.method === 'POST' && !tooLarge\) \{\s*const data = await Astro\.request\.formData\(\);/,
      );
    }
  });

  it('hands the editor the layout list as escaped JSON, read once per page (BR6.2)', () => {
    const editor = SRC['/src/components/PollEditor.astro'];
    expect(editor).toContain('data-poll-layouts set:html={safeJson(layouts)}');
    for (const page of [NEW, EDIT]) {
      expect(page).toContain('await getPollLayoutChoices(supabaseEnv)');
      expect(page).toContain('layouts={layouts}');
    }
    const script = SRC['/src/scripts/pollEditor.ts'];
    expect(script).toContain("'[data-poll-layouts]'");
    expect(script).toContain('data-testid');
  });

  it('shrinks chosen images and checks their total before submitting', () => {
    const script = SRC['/src/scripts/pollEditor.ts'];
    expect(script).toContain('shrinkPollImage(chosen)');
    expect(script).toContain('pollImagesBudgetMessage(');
    expect(script).toContain('await Promise.all(waiting)');
  });
});

describe('the shared view and the public page (FR1.8, BR3.3)', () => {
  it('renders no submit control and disables every input', () => {
    expect(VIEW).not.toMatch(/<form|<button|type="submit"/);
    for (const input of VIEW.match(/<input [^`]*?>/g) ?? []) expect(input).toContain('disabled');
  });

  it('reads the public poll through getPostedPoll and draws a scheduled one with pollViewHtml', () => {
    expect(PUBLIC).toMatch(/await getPostedPoll\(supabaseEnv, pollId\)/);
    expect(PUBLIC).toContain('pollToView(poll, supabaseEnv.url, 320, layoutImages)');
    expect(PUBLIC).toContain("pollViewHtml(view, { note: pollPublicNote('scheduled') })");
    // One request for every Circuits option's layout image (FR6.5).
    expect(PUBLIC).toContain('getLayoutImages(supabaseEnv, pollLayoutIds(poll))');
    expect(PUBLIC).toContain('Astro.response.status = loadFailed ? 503 : 404;');
    expect(PUBLIC).not.toMatch(/getPollForEdit|restGet|fetch\(|\/rest\/v1/);
    const lib = SRC['/src/lib/db/polls.ts'];
    const posted = lib.slice(lib.indexOf('export async function getPostedPoll'));
    expect(posted.slice(0, posted.indexOf('\n}'))).toContain('&status=eq.posted&');
  });
});

describe('voting on the public page (poll voting W3, W4, BR7.3)', () => {
  it('is never shared-cached, because it shows each viewer their own answers', () => {
    expect(PUBLIC).toContain("const NO_STORE = 'private, no-store';");
    expect(PUBLIC).toContain("Astro.response.headers.set('Cache-Control', NO_STORE);");
    expect(PUBLIC).not.toMatch(/s-maxage|stale-while-revalidate|'public/);
  });

  it('is a frontmatter controller: one form read, intent=vote, one write through src/lib, then a redirect', () => {
    expect(PUBLIC.match(/await Astro\.request\.formData\(\)/g)).toHaveLength(1);
    expect(PUBLIC).toContain("String(data.get('intent') ?? '') === 'vote'");
    expect(PUBLIC.match(/await castPollVote\(/g)).toHaveLength(1);
    expect(PUBLIC).toContain('readVoteForm(data, poll)');
    expect(PUBLIC).toMatch(/Location: `\/polls\/\$\{poll\.id\}\?voted=1`/);
    expect(PUBLIC).toContain('status: 303');
    const form = SRC['/src/components/PollVoteForm.astro'];
    expect(form).toMatch(/<form method="POST" data-astro-reload/);
    expect(form).toContain('<input type="hidden" name="intent" value="vote" />');
    for (const button of form.match(/<button[^>]*>/g) ?? []) expect(button).toMatch(/class="btn btn-/);
  });

  it('refuses an oversized vote before reading the body', () => {
    const check = PUBLIC.indexOf("Astro.request.headers.get('content-length')");
    expect(PUBLIC).toContain('const VOTE_BODY_MAX = 64 * 1024;');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(PUBLIC.indexOf('await Astro.request.formData()'));
  });

  it('sets the voter cookie only for a logged-out browser without one, and only after the vote is saved', () => {
    expect(PUBLIC).toContain('const newToken = !accessToken && !voterToken ? newVoterToken() : null;');
    expect(PUBLIC).toContain("if (newToken) headers.append('Set-Cookie', voterCookie(newToken));");
    expect(PUBLIC.indexOf("headers.append('Set-Cookie'")).toBeGreaterThan(PUBLIC.indexOf('await castPollVote('));
    expect(PUBLIC.match(/Set-Cookie/g)).toHaveLength(1);
  });

  it('shows the summary, the form or the closed note, and the form again on ?change=1', () => {
    expect(PUBLIC).toContain("Astro.url.searchParams.get('change') === '1'");
    expect(PUBLIC).toContain('<PollVoteSummary');
    expect(PUBLIC).toContain('<PollVoteForm');
    expect(PUBLIC).toContain("pollPublicNote('closed')");
    const summary = SRC['/src/components/PollVoteSummary.astro'];
    expect(summary).toContain('href={`/polls/${pollId}?change=1`}');
    expect(summary).toContain('Voted as');
  });

  it('reads the driver lists only while the form shows (BR5.4)', () => {
    expect(PUBLIC).toMatch(/const needsSelect = mode === 'form' &&/);
    expect(PUBLIC).toMatch(/const askVerify = mode === 'form' &&/);
    expect(PUBLIC).toContain("getPollDriverChoices(supabaseEnv, poll!.id, 'select')");
    expect(PUBLIC).toContain("getPollDriverChoices(supabaseEnv, poll!.id, 'verify')");
  });

  it('loads its vote script on the poll page only', () => {
    const importers = Object.keys(SRC).filter((path) =>
      /import ['"](?:\.\.\/)+scripts\/pollVoteForm['"]/.test(SRC[path]),
    );
    expect(importers).toEqual(['/src/pages/polls/[id].astro']);
  });
});

describe('the admin results (poll voting FR7, W7)', () => {
  it('reads the results through src/lib with ?responses=N paging and locks the editor once there are votes', () => {
    expect(EDIT).toContain("resultsLimit(Astro.url.searchParams.get('responses'))");
    expect(EDIT).toContain('await getPollResults(');
    expect(EDIT).toContain('const hasVotes = (results?.total ?? 0) > 0;');
    expect(EDIT).toContain('hasVotes={hasVotes}');
    expect(EDIT).toContain('<PollResults pollId={poll.id} results={results} />');
  });

  it('scrolls the Responses table sideways inside overflow-x-auto and links Show more', () => {
    const results = SRC['/src/components/PollResults.astro'];
    expect(results).toMatch(/<div class="overflow-x-auto[^"]*" data-testid="poll-results-table">\s*<table/);
    expect(results).toContain('href={`/admin/polls/${pollId}?responses=${more}`}');
    expect(results).toContain('{results.driver_verification && <th scope="col" class="px-3 py-2">Driver</th>}');
    expect(results).toContain('(picked)');
  });

  it('sends Driver Verification from a hidden field while the editor is locked', () => {
    const editor = SRC['/src/components/PollEditor.astro'];
    expect(editor).toContain("data-locked={hasVotes ? 'true' : 'false'}");
    expect(editor).toContain('<input type="hidden" name="driver_verification" value="on" />');
    expect(editor).not.toContain('is_schedule_vote');
    expect(editor).toContain('name="opens_at"');
    expect(editor).toContain('data-poll-preview-panel');
  });
});

describe('the homepage card (poll voting FR10, NFR3)', () => {
  it('is fetched after load by a script only the homepage imports, into a slot above the results', () => {
    const home = SRC['/src/pages/index.astro'];
    const importers = Object.keys(SRC).filter((path) =>
      /import ['"](?:\.\.\/)+scripts\/homePollCard['"]/.test(SRC[path]),
    );
    expect(importers).toEqual(['/src/pages/index.astro']);
    expect(home.indexOf('data-home-poll-card')).toBeGreaterThan(-1);
    expect(home.indexOf('data-home-poll-card')).toBeLessThan(home.indexOf('data-home-results'));
    // The shell stays shared-cached: the card is per viewer and comes from its own private request.
    expect(home).toContain("'public, s-maxage=60, stale-while-revalidate=300'");
  });

  it('has an endpoint that never sets a cookie and is never shared-cached', () => {
    const api = SRC['/src/pages/api/poll-card.ts'];
    expect(api).toContain("'Cache-Control': 'private, no-store'");
    expect(api).not.toContain('Set-Cookie');
    expect(api).not.toMatch(/newVoterToken|voterCookie/);
  });
});

// Settings → Updates API: the overview the page reads, the update preference,
// Check now, which asks GitHub for the newest release (a stubbed fetch here)
// and stores the answer, closing the Update notice for a version, and Update
// now, which leaves an update request for the Update helper.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getDismissedUpdateVersion,
  getUpdateCheck,
  getUpdatePreference,
  getUpdateRequest,
  updateUsageLimits,
} from '@liedmotif/db';
import {
  connectTestDb,
  TEST_DATABASE_URL,
  truncateTables,
  type TestDb,
} from '@liedmotif/db/testing';
import { APP_VERSION } from '@/lib/admin/app-version';

const holder = vi.hoisted(() => ({ db: null as unknown, admin: true }));
vi.mock('@/lib/db', () => ({ getDb: () => holder.db }));
vi.mock('@/lib/auth/session', () => ({
  getAdminSession: async () => (holder.admin ? { user: { id: 'admin-1' } } : null),
  getAppSession: async () => ({ user: { id: holder.admin ? 'admin-1' : 'member-1' } }),
}));

const updates = await import('@/app/api/settings/updates/route');
const updatesCheck = await import('@/app/api/settings/updates/check/route');
const updatesDismiss = await import('@/app/api/settings/updates/dismiss/route');
const updatesRun = await import('@/app/api/settings/updates/run/route');

const skip = !TEST_DATABASE_URL;
let testDb: TestDb;

/** One version above the running one, so the answer is always "newer". */
const NEWER = APP_VERSION.replace(/^(\d+)\./, (_, major: string) => `${Number(major) + 1}.`);
/** Newer still: a release after the one the Admin closed the notice for. */
const NEWEST = APP_VERSION.replace(/^(\d+)\./, (_, major: string) => `${Number(major) + 2}.`);

function get() {
  return updates.GET(new Request('http://localhost/api/settings/updates'));
}

function savePreference(body: unknown) {
  return updates.PUT(
    new Request('http://localhost/api/settings/updates', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

function dismissNotice(body: unknown) {
  return updatesDismiss.POST(
    new Request('http://localhost/api/settings/updates/dismiss', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

function updateNow() {
  return updatesRun.POST(
    new Request('http://localhost/api/settings/updates/run', { method: 'POST' }),
  );
}

/** Stores `value` under `key` the way the Update helper writes it: SQL, no app code. */
async function store(key: string, value: unknown) {
  await testDb.pool.query(
    `insert into app_settings (key, value) values ($1, $2::jsonb)
     on conflict (key) do update set value = excluded.value`,
    [key, JSON.stringify(value)],
  );
}

/** A helper that reports now, and a newer release found by the last check. */
async function helperReportsAndUpdateIsOut() {
  await store('updateHelperSeenAt', new Date().toISOString().replace(/\.\d+Z$/, 'Z'));
  githubRedirectsTo(`v${NEWER}`);
  await checkNow();
}

function checkNow() {
  return updatesCheck.POST(
    new Request('http://localhost/api/settings/updates/check', { method: 'POST' }),
  );
}

/** GitHub's `releases/latest` redirecting to `tag`. */
function githubRedirectsTo(tag: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: `https://github.com/bergie81/liedmotif/releases/tag/${tag}` },
        }),
    ),
  );
}

function githubUnreachable() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new TypeError('fetch failed');
    }),
  );
}

beforeAll(async () => {
  if (skip) return;
  testDb = await connectTestDb('updates-routes-test');
  holder.db = testDb.db;
}, 60_000);

afterAll(async () => {
  if (skip) return;
  await testDb.pool.end();
});

beforeEach(async () => {
  if (skip) return;
  await truncateTables(testDb.pool, ['app_settings']);
  await updateUsageLimits(testDb.db, { resetTimezone: 'Europe/Berlin' });
  holder.admin = true;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe.skipIf(skip)('GET /api/settings/updates', () => {
  it('shows the running version and no answer before the first check', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({
      runningVersion: APP_VERSION,
      check: { newestVersion: null, checkedAt: null, failedAt: null },
      preference: 'notify',
      timezone: 'Europe/Berlin',
      updateAvailable: false,
      noticeShown: false,
      checkFailed: false,
      releaseNotesUrl: null,
      helper: 'missing',
      helperSeenAt: null,
      offer: { updateNow: false, commands: false, running: false, lastAttempt: null },
    });
  });

  it('shows the last attempt with its result', async () => {
    const attempt = {
      startedAt: '2026-12-05T09:00:00.000Z',
      finishedAt: '2026-12-05T09:03:00.000Z',
      result: 'backup-failed',
      fromVersion: APP_VERSION,
      toVersion: NEWER,
    };
    await store('updateAttempt', attempt);

    expect((await (await get()).json()).data.offer.lastAttempt).toEqual(attempt);
  });

  it('reads a stored attempt that is not one the helper writes as no attempt', async () => {
    for (const attempt of [
      {
        startedAt: 'yesterday',
        finishedAt: null,
        result: null,
        fromVersion: null,
        toVersion: null,
      },
      {
        startedAt: '2026-12-05T09:00:00.000Z',
        finishedAt: '2026-12-05T09:03:00.000Z',
        result: 'exploded',
        fromVersion: null,
        toVersion: null,
      },
      {
        startedAt: '2026-12-05T09:00:00.000Z',
        finishedAt: '2026-12-05T09:03:00.000Z',
        result: null,
        fromVersion: null,
        toVersion: null,
      },
      'running',
    ]) {
      await store('updateAttempt', attempt);
      const { offer } = (await (await get()).json()).data;
      expect(offer, JSON.stringify(attempt)).toMatchObject({ running: false, lastAttempt: null });
    }
  });
});

describe.skipIf(skip)('PUT /api/settings/updates', () => {
  it('saves the update preference and answers the overview with it', async () => {
    const res = await savePreference({ preference: 'off' });

    expect(res.status).toBe(200);
    expect((await res.json()).data.preference).toBe('off');
    expect((await (await get()).json()).data.preference).toBe('off');

    await savePreference({ preference: 'notify' });
    expect(await getUpdatePreference(testDb.db)).toBe('notify');
  });

  it('rejects an unknown value', async () => {
    await savePreference({ preference: 'off' });

    for (const body of [{ preference: 'sometimes' }, { preference: 'off', extra: true }, {}]) {
      const res = await savePreference(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(await getUpdatePreference(testDb.db)).toBe('off');
  });

  it('saves Install automatically while the Update helper reports', async () => {
    await store('updateHelperSeenAt', new Date().toISOString().replace(/\.\d+Z$/, 'Z'));

    const res = await savePreference({ preference: 'automatic' });

    expect(res.status).toBe(200);
    expect((await res.json()).data.preference).toBe('automatic');
    expect(await getUpdatePreference(testDb.db)).toBe('automatic');
  });

  it('refuses Install automatically while the Update helper is missing or silent', async () => {
    for (const seenAt of [null, new Date(Date.now() - 60 * 60_000).toISOString()]) {
      if (seenAt) await store('updateHelperSeenAt', seenAt);

      const res = await savePreference({ preference: 'automatic' });

      expect(res.status, String(seenAt)).toBe(409);
      expect((await res.json()).error.code).toBe('conflict');
    }
    expect(await getUpdatePreference(testDb.db)).toBe('notify');
  });
});

describe.skipIf(skip)('POST /api/settings/updates/check', () => {
  it('still asks GitHub when update checks are off', async () => {
    await savePreference({ preference: 'off' });
    githubRedirectsTo(`v${NEWER}`);

    const res = await checkNow();

    expect(res.status).toBe(200);
    expect((await res.json()).data).toMatchObject({
      check: { newestVersion: NEWER },
      preference: 'off',
      updateAvailable: true,
    });
  });

  it('stores a newer release and answers that an update is available', async () => {
    githubRedirectsTo(`v${NEWER}`);
    const before = Date.now();

    const res = await checkNow();

    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data).toMatchObject({
      runningVersion: APP_VERSION,
      check: { newestVersion: NEWER, failedAt: null },
      updateAvailable: true,
      checkFailed: false,
      releaseNotesUrl: `https://github.com/bergie81/liedmotif/releases/tag/v${NEWER}`,
    });
    expect(Date.parse(data.check.checkedAt)).toBeGreaterThanOrEqual(before);
    expect((await (await get()).json()).data).toEqual(data);
  });

  it('answers up to date when the newest release is the running version', async () => {
    githubRedirectsTo(`v${APP_VERSION}`);
    const { data } = await (await checkNow()).json();
    expect(data.check.newestVersion).toBe(APP_VERSION);
    expect(data.updateAvailable).toBe(false);
  });

  it('keeps the last good answer when GitHub cannot be reached, and records the failure', async () => {
    githubRedirectsTo(`v${NEWER}`);
    const good = (await (await checkNow()).json()).data.check;

    githubUnreachable();
    const res = await checkNow();

    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data).toMatchObject({
      check: { newestVersion: NEWER, checkedAt: good.checkedAt },
      updateAvailable: true,
      checkFailed: true,
    });
    expect(Date.parse(data.check.failedAt)).toBeGreaterThanOrEqual(Date.parse(good.checkedAt));
  });

  it('clears the failure once a later check reaches GitHub', async () => {
    githubUnreachable();
    await checkNow();

    githubRedirectsTo(`v${NEWER}`);
    const { data } = await (await checkNow()).json();

    expect(data).toMatchObject({
      check: { newestVersion: NEWER, failedAt: null },
      checkFailed: false,
    });
  });

  it('records a failure when the repository has no release', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(null, {
            status: 302,
            headers: { location: 'https://github.com/bergie81/liedmotif/releases' },
          }),
      ),
    );
    const { data } = await (await checkNow()).json();
    expect(data.check.newestVersion).toBeNull();
    expect(data.checkFailed).toBe(true);
  });
});

describe.skipIf(skip)('POST /api/settings/updates/dismiss', () => {
  it('closes the Update notice for that version, and keeps the update available', async () => {
    githubRedirectsTo(`v${NEWER}`);
    expect((await (await checkNow()).json()).data.noticeShown).toBe(true);

    const res = await dismissNotice({ version: NEWER });

    expect(res.status).toBe(200);
    expect((await res.json()).data).toMatchObject({ updateAvailable: true, noticeShown: false });
    expect((await (await get()).json()).data).toMatchObject({
      updateAvailable: true,
      noticeShown: false,
    });
    expect(await getDismissedUpdateVersion(testDb.db)).toBe(NEWER);
  });

  it('shows the notice again once a release newer than the dismissed one is out', async () => {
    githubRedirectsTo(`v${NEWER}`);
    await checkNow();
    await dismissNotice({ version: NEWER });

    githubRedirectsTo(`v${NEWEST}`);
    const { data } = await (await checkNow()).json();

    expect(data).toMatchObject({ check: { newestVersion: NEWEST }, noticeShown: true });
  });

  it('keeps a newer dismissal when a stale tab closes the notice for an older release', async () => {
    githubRedirectsTo(`v${NEWEST}`);
    await checkNow();
    await dismissNotice({ version: NEWEST });

    const res = await dismissNotice({ version: NEWER });

    expect(res.status).toBe(200);
    expect((await res.json()).data.noticeShown).toBe(false);
    expect(await getDismissedUpdateVersion(testDb.db)).toBe(NEWEST);
  });

  it('rejects anything that is not a release version', async () => {
    for (const body of [{ version: 'nightly' }, { version: `v${NEWER}` }, { version: '' }, {}]) {
      const res = await dismissNotice(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(await getDismissedUpdateVersion(testDb.db)).toBeNull();
    expect(await getUpdateRequest(testDb.db)).toBeNull();
  });
});

describe.skipIf(skip)('POST /api/settings/updates/run', () => {
  it('leaves an update request for the helper and answers that an update is running', async () => {
    await helperReportsAndUpdateIsOut();
    const before = Date.now();

    const res = await updateNow();

    expect(res.status).toBe(200);
    expect((await res.json()).data.offer).toEqual({
      updateNow: false,
      commands: false,
      running: true,
      lastAttempt: null,
    });
    const request = await getUpdateRequest(testDb.db);
    expect(Date.parse(request!.requestedAt)).toBeGreaterThanOrEqual(before);
  });

  it('refuses a second press while the helper has not taken the first request yet', async () => {
    await helperReportsAndUpdateIsOut();
    await updateNow();
    const first = await getUpdateRequest(testDb.db);

    const res = await updateNow();

    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe('conflict');
    expect(await getUpdateRequest(testDb.db)).toEqual(first);
  });

  it('refuses while an attempt runs, and writes no request', async () => {
    await helperReportsAndUpdateIsOut();
    await store('updateAttempt', {
      startedAt: new Date().toISOString(),
      finishedAt: null,
      result: null,
      fromVersion: APP_VERSION,
      toVersion: null,
    });

    const res = await updateNow();

    expect(res.status).toBe(409);
    expect(await getUpdateRequest(testDb.db)).toBeNull();
  });

  it('refuses while the helper does not report, so no request waits for it to come back', async () => {
    githubRedirectsTo(`v${NEWER}`);
    await checkNow();
    await store('updateHelperSeenAt', new Date(Date.now() - 60 * 60_000).toISOString());

    const res = await updateNow();

    expect(res.status).toBe(409);
    expect(await getUpdateRequest(testDb.db)).toBeNull();
  });

  it('refuses when no newer release is known, and writes no request', async () => {
    await store('updateHelperSeenAt', new Date().toISOString().replace(/\.\d+Z$/, 'Z'));

    const res = await updateNow();

    expect(res.status).toBe(409);
    expect(await getUpdateRequest(testDb.db)).toBeNull();
  });
});

describe.skipIf(skip)('Member access', () => {
  // `requireAdminOwnerId` refuses a Member exactly like a signed-out caller
  // (401), so a Member learns nothing about the Instance's version.
  it('refuses a Member on every updates route, never asking GitHub or storing anything', async () => {
    holder.admin = false;
    githubRedirectsTo(`v${NEWER}`);

    const responses = [
      await get(),
      await savePreference({ preference: 'off' }),
      await checkNow(),
      await dismissNotice({ version: NEWER }),
      await updateNow(),
    ];

    expect(responses.map((res) => res.status)).toEqual([401, 401, 401, 401, 401]);
    for (const res of responses) expect((await res.json()).error.code).toBe('unauthorized');
    expect(fetch).not.toHaveBeenCalled();
    expect(await getUpdateCheck(testDb.db)).toEqual({
      newestVersion: null,
      checkedAt: null,
      failedAt: null,
    });
    expect(await getUpdatePreference(testDb.db)).toBe('notify');
    expect(await getDismissedUpdateVersion(testDb.db)).toBeNull();
    expect(await getUpdateRequest(testDb.db)).toBeNull();
  });
});

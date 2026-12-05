// Automatic updates: at night in the Instance timezone, with nobody listening
// and nothing generating, the worker writes the same update request Update now
// writes, once per version.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  getUpdateRequest,
  recordUpdateCheck,
  setUpdatePreference,
  updateUsageLimits,
} from '@liedmotif/db';
import {
  connectTestDb,
  createGenerationRequest,
  createProviderJob,
  createUser,
  GENERATION_FIXTURE_TABLES,
  TEST_DATABASE_URL,
  truncateTables,
  type TestDb,
} from '@liedmotif/db/testing';
import { createRequestAutomaticUpdateTask } from './request-automatic-update';

const describeIfDb = TEST_DATABASE_URL ? describe : describe.skip;

/** 04:30 in Berlin (UTC+1 in December): inside the night window. */
const NIGHT = new Date('2026-12-05T03:30:00Z');
const RUNNING = '0.1.1';

describeIfDb('request-automatic-update', () => {
  let ctx: TestDb;
  beforeAll(async () => {
    ctx = await connectTestDb('liedmotif-request-automatic-update-test');
  }, 60_000);
  afterAll(async () => {
    await ctx?.pool.end();
  });
  beforeEach(async () => {
    await truncateTables(ctx.pool, [
      'app_settings',
      'listening_occurrences',
      ...GENERATION_FIXTURE_TABLES,
    ]);
    await everyConditionHolds();
  });

  const helpers = { logger: { info: () => undefined } } as never;

  function run(now: Date = NIGHT) {
    return createRequestAutomaticUpdateTask({
      db: ctx.db,
      runningVersion: RUNNING,
      now: () => now,
    })({}, helpers);
  }

  /** Stores `value` under `key` the way the Update helper writes it: SQL, no app code. */
  async function store(key: string, value: unknown) {
    await ctx.pool.query(
      `insert into app_settings (key, value) values ($1, $2::jsonb)
       on conflict (key) do update set value = excluded.value`,
      [key, JSON.stringify(value)],
    );
  }

  function helperReportsAt(at: Date) {
    return store('updateHelperSeenAt', at.toISOString().replace(/\.\d+Z$/, 'Z'));
  }

  async function everyConditionHolds() {
    await setUpdatePreference(ctx.db, 'automatic');
    await updateUsageLimits(ctx.db, { resetTimezone: 'Europe/Berlin' });
    await recordUpdateCheck(ctx.db, { ok: true, version: '0.2.0' }, NIGHT);
    await helperReportsAt(NIGHT);
  }

  async function trackPlayedAt(at: Date) {
    const owner = await createUser(ctx.db);
    await ctx.pool.query(
      `insert into listening_occurrences
         (owner_user_id, occurrence_id, analytics_track_id, surface, started_at, last_listened_at)
       values ($1, gen_random_uuid(), gen_random_uuid(), 'playlist', $2, $2)`,
      [owner, at.toISOString()],
    );
  }

  async function generationInFlight() {
    const owner = await createUser(ctx.db);
    const requestId = await createGenerationRequest(ctx.db, { ownerUserId: owner });
    await createProviderJob(ctx.db, {
      generationRequestId: requestId,
      submitState: 'submitted',
      normalizedStatus: 'processing',
    });
  }

  it('writes an update request at night when every condition holds', async () => {
    await run();

    expect(await getUpdateRequest(ctx.db)).toEqual({ requestedAt: NIGHT.toISOString() });
  });

  it('writes nothing unless Install automatically is on', async () => {
    await setUpdatePreference(ctx.db, 'notify');
    await run();
    expect(await getUpdateRequest(ctx.db)).toBeNull();
  });

  it('writes nothing without a newer release', async () => {
    await recordUpdateCheck(ctx.db, { ok: true, version: RUNNING }, NIGHT);
    await run();
    expect(await getUpdateRequest(ctx.db)).toBeNull();
  });

  it('writes nothing while the Update helper does not report', async () => {
    await helperReportsAt(new Date(NIGHT.getTime() - 60 * 60_000));
    await run();
    expect(await getUpdateRequest(ctx.db)).toBeNull();
  });

  it('writes nothing outside 04:00 to 06:00 in the Instance timezone', async () => {
    const daytime = new Date('2026-12-05T13:30:00Z');
    await helperReportsAt(daytime);
    await run(daytime);
    expect(await getUpdateRequest(ctx.db)).toBeNull();
  });

  it('waits while a Track played in the last 15 minutes', async () => {
    await trackPlayedAt(new Date(NIGHT.getTime() - 5 * 60_000));
    await run();
    expect(await getUpdateRequest(ctx.db)).toBeNull();
  });

  it('does not wait for a Track that played longer ago', async () => {
    await trackPlayedAt(new Date(NIGHT.getTime() - 20 * 60_000));
    await run();
    expect(await getUpdateRequest(ctx.db)).not.toBeNull();
  });

  it('waits while a generation is in flight', async () => {
    await generationInFlight();
    await run();
    expect(await getUpdateRequest(ctx.db)).toBeNull();
  });

  it('never requests the same version twice, whatever the first attempt did', async () => {
    await run();
    const first = await getUpdateRequest(ctx.db);
    // The helper took it and failed; the next night the same release is still newest.
    await store('updateAttempt', {
      startedAt: '2026-12-05T03:31:00.000Z',
      finishedAt: '2026-12-05T03:33:00.000Z',
      result: 'update-failed',
      fromVersion: RUNNING,
      toVersion: '0.2.0',
    });
    const nextNight = new Date(NIGHT.getTime() + 24 * 60 * 60_000);
    await helperReportsAt(nextNight);

    await run(nextNight);

    expect(await getUpdateRequest(ctx.db)).toEqual(first);
  });

  it('never requests a release the helper already tried after an earlier request', async () => {
    await run();
    const first = await getUpdateRequest(ctx.db);
    // 0.2.1 came out before the helper ran, so it tried 0.2.1, not 0.2.0, and failed.
    await store('updateAttempt', {
      startedAt: '2026-12-05T03:31:00.000Z',
      finishedAt: '2026-12-05T03:33:00.000Z',
      result: 'backup-failed',
      fromVersion: RUNNING,
      toVersion: '0.2.1',
    });
    const nextNight = new Date(NIGHT.getTime() + 24 * 60 * 60_000);
    await recordUpdateCheck(ctx.db, { ok: true, version: '0.2.1' }, nextNight);
    await helperReportsAt(nextNight);

    await run(nextNight);

    expect(await getUpdateRequest(ctx.db)).toEqual(first);
  });

  it('requests a newer release after an earlier one was tried', async () => {
    await run();
    await store('updateAttempt', {
      startedAt: '2026-12-05T03:31:00.000Z',
      finishedAt: '2026-12-05T03:33:00.000Z',
      result: 'update-failed',
      fromVersion: RUNNING,
      toVersion: '0.2.0',
    });
    const nextNight = new Date(NIGHT.getTime() + 24 * 60 * 60_000);
    await recordUpdateCheck(ctx.db, { ok: true, version: '0.2.1' }, nextNight);
    await helperReportsAt(nextNight);

    await run(nextNight);

    expect(await getUpdateRequest(ctx.db)).toEqual({ requestedAt: nextNight.toISOString() });
  });
});

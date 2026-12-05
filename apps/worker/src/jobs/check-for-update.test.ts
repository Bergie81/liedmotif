// The daily update check: asks for the newest release (a stubbed lookup here)
// and stores the answer where Check now stores it, unless update checks are off.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getUpdateCheck, setUpdatePreference } from '@liedmotif/db';
import {
  connectTestDb,
  TEST_DATABASE_URL,
  truncateTables,
  type TestDb,
} from '@liedmotif/db/testing';
import type { ReleaseLookup } from '@liedmotif/shared';
import { createCheckForUpdateTask } from './check-for-update';

const describeIfDb = TEST_DATABASE_URL ? describe : describe.skip;

describeIfDb('check-for-update', () => {
  let ctx: TestDb;
  beforeAll(async () => {
    ctx = await connectTestDb('liedmotif-check-for-update-test');
  }, 60_000);
  afterAll(async () => {
    await ctx?.pool.end();
  });
  beforeEach(async () => {
    await truncateTables(ctx.pool, ['app_settings']);
  });

  const helpers = { logger: { info: () => undefined } } as never;

  function run(lookup: () => Promise<ReleaseLookup>) {
    return createCheckForUpdateTask({ db: ctx.db, lookup })({}, helpers);
  }

  it('stores the newest release by default', async () => {
    const before = Date.now();

    await run(async () => ({ ok: true, version: '0.3.0' }));

    const check = await getUpdateCheck(ctx.db);
    expect(check.newestVersion).toBe('0.3.0');
    expect(check.failedAt).toBeNull();
    expect(Date.parse(check.checkedAt!)).toBeGreaterThanOrEqual(before);
  });

  it('keeps the last good answer when the lookup fails, and records the failure time', async () => {
    await run(async () => ({ ok: true, version: '0.3.0' }));
    const good = await getUpdateCheck(ctx.db);

    await run(async () => ({ ok: false }));

    const check = await getUpdateCheck(ctx.db);
    expect(check).toMatchObject({ newestVersion: '0.3.0', checkedAt: good.checkedAt });
    expect(Date.parse(check.failedAt!)).toBeGreaterThanOrEqual(Date.parse(good.checkedAt!));
  });

  it('never asks GitHub and stores nothing when update checks are off', async () => {
    await setUpdatePreference(ctx.db, 'off');
    const lookup = vi.fn(async (): Promise<ReleaseLookup> => ({ ok: true, version: '0.3.0' }));

    await run(lookup);

    expect(lookup).not.toHaveBeenCalled();
    expect(await getUpdateCheck(ctx.db)).toEqual({
      newestVersion: null,
      checkedAt: null,
      failedAt: null,
    });
  });
});

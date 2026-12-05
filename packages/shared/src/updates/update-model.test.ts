import { describe, expect, it } from 'vitest';
import {
  isUpdateAvailable,
  isUpdateDotShown,
  isUpdateNoticeShown,
  lastCheckFailed,
  updateHelperState,
  updatesPageOffer,
} from './update-model';
import type { UpdateAttempt } from '../contracts/updates';

describe('isUpdateAvailable', () => {
  it('says yes when the newest release is newer than the running version', () => {
    expect(isUpdateAvailable('0.2.0', '0.1.1')).toBe(true);
    expect(isUpdateAvailable('0.1.2', '0.1.1')).toBe(true);
    expect(isUpdateAvailable('1.0.0', '0.9.9')).toBe(true);
  });

  it('compares each part as a number, not as text', () => {
    expect(isUpdateAvailable('0.10.0', '0.9.0')).toBe(true);
    expect(isUpdateAvailable('0.9.0', '0.10.0')).toBe(false);
  });

  it('says no for the same version, or an older one', () => {
    expect(isUpdateAvailable('0.1.1', '0.1.1')).toBe(false);
    expect(isUpdateAvailable('0.1.0', '0.1.1')).toBe(false);
    expect(isUpdateAvailable('0.9.9', '1.0.0')).toBe(false);
  });

  it('never offers a prerelease', () => {
    expect(isUpdateAvailable('0.2.0-rc.1', '0.1.1')).toBe(false);
  });

  it('says no for anything that is not a version, or no check at all', () => {
    expect(isUpdateAvailable('nightly', '0.1.1')).toBe(false);
    expect(isUpdateAvailable('0.2', '0.1.1')).toBe(false);
    expect(isUpdateAvailable('', '0.1.1')).toBe(false);
    expect(isUpdateAvailable(null, '0.1.1')).toBe(false);
    expect(isUpdateAvailable('0.2.0', 'local')).toBe(false);
  });

  it('accepts a tag-style leading v on the newest release', () => {
    expect(isUpdateAvailable('v0.2.0', '0.1.1')).toBe(true);
  });
});

describe('lastCheckFailed', () => {
  it('is false before any check', () => {
    expect(lastCheckFailed({ newestVersion: null, checkedAt: null, failedAt: null })).toBe(false);
  });

  it('is true when the newest attempt failed, with or without an earlier answer', () => {
    expect(
      lastCheckFailed({ newestVersion: null, checkedAt: null, failedAt: '2026-12-05T08:00:00Z' }),
    ).toBe(true);
    expect(
      lastCheckFailed({
        newestVersion: '0.2.0',
        checkedAt: '2026-12-04T08:00:00Z',
        failedAt: '2026-12-05T08:00:00Z',
      }),
    ).toBe(true);
  });

  it('is true when the failure came in the same millisecond as the last good answer', () => {
    expect(
      lastCheckFailed({
        newestVersion: '0.2.0',
        checkedAt: '2026-12-05T08:00:00.000Z',
        failedAt: '2026-12-05T08:00:00.000Z',
      }),
    ).toBe(true);
  });

  it('is false once a later check succeeded', () => {
    expect(
      lastCheckFailed({
        newestVersion: '0.2.0',
        checkedAt: '2026-12-05T09:00:00Z',
        failedAt: '2026-12-05T08:00:00Z',
      }),
    ).toBe(false);
  });
});

describe('isUpdateNoticeShown', () => {
  it('shows the notice for a newer release nobody closed yet', () => {
    expect(isUpdateNoticeShown('0.3.0', '0.2.0', null)).toBe(true);
  });

  it('stays closed for the version the Admin dismissed', () => {
    expect(isUpdateNoticeShown('0.3.0', '0.2.0', '0.3.0')).toBe(false);
  });

  it('shows again once a release newer than the dismissed one is out', () => {
    expect(isUpdateNoticeShown('0.4.0', '0.2.0', '0.3.0')).toBe(true);
    expect(isUpdateNoticeShown('0.10.0', '0.2.0', '0.9.0')).toBe(true);
  });

  it('never shows when the Instance already runs the newest release', () => {
    expect(isUpdateNoticeShown('0.3.0', '0.3.0', null)).toBe(false);
    expect(isUpdateNoticeShown('0.3.0', '0.4.0', null)).toBe(false);
  });

  it('never shows without an answer: checks off before any check, or only failed checks', () => {
    expect(isUpdateNoticeShown(null, '0.2.0', null)).toBe(false);
  });

  it('ignores a dismissed value that is not a version', () => {
    expect(isUpdateNoticeShown('0.3.0', '0.2.0', 'nightly')).toBe(true);
  });
});

describe('isUpdateDotShown', () => {
  it('shows while a newer release is out, whether or not the notice was dismissed', () => {
    expect(isUpdateDotShown('0.3.0', '0.2.0')).toBe(true);
  });

  it('goes away by itself once the Instance runs the newest release', () => {
    expect(isUpdateDotShown('0.3.0', '0.3.0')).toBe(false);
  });

  it('never shows without an answer', () => {
    expect(isUpdateDotShown(null, '0.2.0')).toBe(false);
  });
});

describe('updateHelperState', () => {
  const now = new Date('2026-12-05T10:00:00Z');

  it('is present when the helper reported within the last few minutes', () => {
    expect(updateHelperState('2026-12-05T09:59:30Z', now)).toBe('present');
    expect(updateHelperState('2026-12-05T09:56:00Z', now)).toBe('present');
  });

  it('is silent when the helper reported before, but not for a few minutes', () => {
    expect(updateHelperState('2026-12-05T09:50:00Z', now)).toBe('silent');
    expect(updateHelperState('2026-11-01T10:00:00Z', now)).toBe('silent');
  });

  it('is missing when no helper ever reported', () => {
    expect(updateHelperState(null, now)).toBe('missing');
    expect(updateHelperState('not a time', now)).toBe('missing');
  });

  it('counts a report a little ahead of this clock as present', () => {
    expect(updateHelperState('2026-12-05T10:00:05Z', now)).toBe('present');
  });

  it('never counts a report far ahead of this clock as present: the clock was set back', () => {
    expect(updateHelperState('2026-12-05T11:00:00Z', now)).toBe('silent');
  });
});

describe('updatesPageOffer', () => {
  const finished: UpdateAttempt = {
    startedAt: '2026-12-05T09:00:00.000Z',
    finishedAt: '2026-12-05T09:03:00.000Z',
    result: 'updated',
    fromVersion: '0.1.1',
    toVersion: '0.2.0',
  };
  const unfinished: UpdateAttempt = {
    ...finished,
    finishedAt: null,
    result: null,
    toVersion: null,
  };
  const quiet = { updateAvailable: true, helper: 'present', request: null, attempt: null } as const;

  it('offers Update now, and no commands, when an update is available and the helper reports', () => {
    expect(updatesPageOffer(quiet)).toEqual({
      updateNow: true,
      commands: false,
      running: false,
      lastAttempt: null,
    });
  });

  it('shows the commands instead while the helper is silent or missing', () => {
    for (const helper of ['silent', 'missing'] as const) {
      expect(updatesPageOffer({ ...quiet, helper })).toMatchObject({
        updateNow: false,
        commands: true,
      });
    }
  });

  it('offers neither without an update', () => {
    expect(updatesPageOffer({ ...quiet, updateAvailable: false })).toMatchObject({
      updateNow: false,
      commands: false,
    });
  });

  it('says an update is running while the attempt has no end, even with the helper busy and silent', () => {
    expect(updatesPageOffer({ ...quiet, helper: 'silent', attempt: unfinished })).toEqual({
      updateNow: false,
      commands: false,
      running: true,
      lastAttempt: null,
    });
  });

  it('says an update is running once requested, while the helper reports and has not taken it yet', () => {
    const request = { requestedAt: '2026-12-05T10:00:00.000Z' };
    expect(updatesPageOffer({ ...quiet, request, attempt: finished })).toEqual({
      updateNow: false,
      commands: false,
      running: true,
      lastAttempt: null,
    });
  });

  it('does not count a request as running while no helper reports to take it', () => {
    const request = { requestedAt: '2026-12-05T10:00:00.000Z' };
    expect(updatesPageOffer({ ...quiet, helper: 'missing', request })).toMatchObject({
      running: false,
      commands: true,
    });
  });

  it('counts a request made during an attempt as handled by that attempt', () => {
    const request = { requestedAt: '2026-12-05T09:01:00.000Z' };
    expect(updatesPageOffer({ ...quiet, request, attempt: finished })).toMatchObject({
      running: false,
      updateNow: true,
    });
  });

  it('shows the last finished attempt, with or without an update to offer', () => {
    const failed: UpdateAttempt = { ...finished, result: 'backup-failed' };
    expect(updatesPageOffer({ ...quiet, attempt: failed }).lastAttempt).toEqual(failed);
    expect(
      updatesPageOffer({ ...quiet, updateAvailable: false, attempt: finished }).lastAttempt,
    ).toEqual(finished);
  });
});

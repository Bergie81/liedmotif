import { describe, expect, it } from 'vitest';
import { isUpdateAvailable, lastCheckFailed } from './update-model';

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

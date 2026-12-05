// The update model: pure answers about the stored update check, so every reader
// answers "is an update available?" the same way.

import type { UpdateCheck } from '../contracts/updates';

/** A finished release: plain `X.Y.Z`, optionally tag-style with a leading `v`. */
const RELEASE_VERSION = /^v?(\d+)\.(\d+)\.(\d+)$/;

function parseRelease(version: string): [number, number, number] | null {
  const match = RELEASE_VERSION.exec(version);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/** Whether finished release `a` is newer than finished release `b`. */
function isNewerRelease(a: [number, number, number], b: [number, number, number]): boolean {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i]! > b[i]!;
  }
  return false;
}

/**
 * Whether `newest` is a finished release newer than `running`. A prerelease or
 * anything else that is not `X.Y.Z`, on either side, is never an update, so an
 * Instance on a hand-picked or local build is never told to move.
 */
export function isUpdateAvailable(newest: string | null, running: string): boolean {
  return newerRelease(newest, running) !== null;
}

/** `newest` parsed, when it is a finished release newer than `running`; else null. */
function newerRelease(newest: string | null, running: string): [number, number, number] | null {
  const next = newest === null ? null : parseRelease(newest);
  const current = parseRelease(running);
  return next !== null && current !== null && isNewerRelease(next, current) ? next : null;
}

/**
 * The Update notice on the start screen: shown while an update is available
 * and the Admin has not closed it for that version. Closing it for one version
 * never hides a newer one.
 */
export function isUpdateNoticeShown(
  newest: string | null,
  running: string,
  dismissed: string | null,
): boolean {
  const next = newerRelease(newest, running);
  if (next === null) return false;
  const closed = dismissed === null ? null : parseRelease(dismissed);
  return closed === null || isNewerRelease(next, closed);
}

/**
 * The dot on the Settings entry, and the hub's "Update available" label: shown
 * while an update is available, whether or not the notice was closed.
 */
export function isUpdateDotShown(newest: string | null, running: string): boolean {
  return isUpdateAvailable(newest, running);
}

/** The newest check attempt failed (the last good answer, if any, still stands). */
export function lastCheckFailed(check: UpdateCheck): boolean {
  if (!check.failedAt) return false;
  return !check.checkedAt || Date.parse(check.failedAt) > Date.parse(check.checkedAt);
}

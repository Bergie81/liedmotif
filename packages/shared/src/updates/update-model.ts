// The update model: pure answers about the stored update check, shared by the
// web app and the worker so both read "is an update available?" the same way.

import type { UpdateCheck } from '../contracts/updates';

/** A finished release: plain `X.Y.Z`, optionally tag-style with a leading `v`. */
const RELEASE_VERSION = /^v?(\d+)\.(\d+)\.(\d+)$/;

function parseRelease(version: string): [number, number, number] | null {
  const match = RELEASE_VERSION.exec(version);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/**
 * Whether `newest` is a finished release newer than `running`. A prerelease or
 * anything else that is not `X.Y.Z`, on either side, is never an update, so an
 * Instance on a hand-picked or local build is never told to move.
 */
export function isUpdateAvailable(newest: string | null, running: string): boolean {
  const next = newest === null ? null : parseRelease(newest);
  const current = parseRelease(running);
  if (!next || !current) return false;
  for (let i = 0; i < 3; i++) {
    if (next[i] !== current[i]) return next[i]! > current[i]!;
  }
  return false;
}

/** The newest check attempt failed (the last good answer, if any, still stands). */
export function lastCheckFailed(check: UpdateCheck): boolean {
  if (!check.failedAt) return false;
  return !check.checkedAt || Date.parse(check.failedAt) > Date.parse(check.checkedAt);
}

'use client';

// The Player volume: the listener's own level for the whole Player, one value
// per browser tab. It is not a controller's output level — that is the fade
// handle the Session handoff and the Sleep Timer drive and reset to 1 — and
// every deck rig multiplies the two, so a fade runs from and back to this level.
//
// The level is kept per device, so a phone and a laptop each keep their own.
// The mute is not kept: a reload never starts silent from a forgotten mute.

import { useSyncExternalStore } from 'react';
import { readBrowserPreference, writeBrowserPreference } from '@/lib/browser-preferences';

export interface PlayerVolume {
  /** 0–1. While muted it keeps the level unmute brings back. */
  level: number;
  muted: boolean;
}

/** A wheel step moves the level by 5 %; the slider moves by 1 %. */
const WHEEL_STEP = 0.05;

/** Where unmute lands when the level itself was 0, so it is never silent. */
const UNMUTE_FROM_ZERO_LEVEL = 0.5;

const FULL: PlayerVolume = { level: 1, muted: false };

const LEVEL_KEY = 'liedmotif-player-volume';

/** The level this device kept, or full volume when it kept none that is valid. */
function readStoredLevel(): number {
  const stored = readBrowserPreference(LEVEL_KEY)?.trim();
  const level = stored ? Number(stored) : Number.NaN;
  return level >= 0 && level <= 1 ? level : FULL.level;
}

let state: PlayerVolume = { level: readStoredLevel(), muted: false };
const listeners = new Set<() => void>();

function update(next: PlayerVolume): void {
  if (next.level === state.level && next.muted === state.muted) return;
  if (next.level !== state.level) writeBrowserPreference(LEVEL_KEY, String(next.level));
  state = next;
  for (const listener of listeners) listener();
}

function clampLevel(level: number): number {
  return Math.min(1, Math.max(0, level));
}

export function getPlayerVolume(): PlayerVolume {
  return state;
}

/** Silent by mute or by a level of 0. */
function playerVolumeSilent(volume: PlayerVolume): boolean {
  return volume.muted || volume.level === 0;
}

/** The level the listener sees and hears: 0 while silent. */
export function shownPlayerVolumeLevel(volume: PlayerVolume): number {
  return playerVolumeSilent(volume) ? 0 : volume.level;
}

/** Setting a level always means "this loud", so it unmutes. */
export function setPlayerVolumeLevel(level: number): void {
  update({ level: clampLevel(level), muted: false });
}

/** One wheel step up (1) or down (-1) from the level the listener hears. Down
 * from silence changes nothing, so a mute keeps the level unmute restores. */
export function stepPlayerVolume(direction: 1 | -1): void {
  if (direction < 0 && playerVolumeSilent(state)) return;
  const next = shownPlayerVolumeLevel(state) + direction * WHEEL_STEP;
  setPlayerVolumeLevel(Math.round(next * 100) / 100);
}

export function togglePlayerVolumeMute(): void {
  if (!playerVolumeSilent(state)) {
    update({ ...state, muted: true });
    return;
  }
  update({ level: state.level === 0 ? UNMUTE_FROM_ZERO_LEVEL : state.level, muted: false });
}

export function subscribePlayerVolume(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The gain the decks multiply in: level² so the middle of the slider sounds
 * about half as loud, and 0 while silent. */
export function playerVolumeGain(): number {
  const level = shownPlayerVolumeLevel(state);
  return level * level;
}

export function usePlayerVolume(): PlayerVolume {
  return useSyncExternalStore(subscribePlayerVolume, getPlayerVolume, () => FULL);
}

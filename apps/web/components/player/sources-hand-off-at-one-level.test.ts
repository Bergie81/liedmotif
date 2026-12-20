// @vitest-environment jsdom

// Engaging another source while music plays arms it muted behind that music,
// then crossfades the two hosts once it plays. Each host's output level is the
// one handle both that crossfade and the Sleep Timer fade write, and the
// transport the listener sees belongs to the incoming host alone.

import { createElement as h } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionSummary } from '@liedmotif/shared';
import type { PlaybackControllerApi } from './playback-controller-api';

interface FakeHost {
  player: PlaybackControllerApi;
  /** Every output level written to the host, its mount level first. */
  levels: number[];
  mounted: boolean;
  rerender: () => void;
}

const hosts = vi.hoisted(() => new Map<string, FakeHost>());

vi.mock('./use-playback-controller', async () => {
  const { useEffect, useReducer } = await import('react');
  return {
    usePlaybackController: (
      source: { kind: 'session'; sessionId: string },
      init: { initialOutputVolume?: number },
    ) => {
      const [, rerender] = useReducer((count: number) => count + 1, 0);
      let host = hosts.get(source.sessionId);
      if (!host) {
        const levels = [init.initialOutputVolume ?? 1];
        const created: FakeHost = {
          levels,
          mounted: true,
          rerender: () => undefined,
          player: {
            status: 'loading',
            sessionStatus: 'active',
            playIntentPending: true,
            blendSettled: true,
            blendEnabled: true,
            deckARef: { current: null },
            deckBRef: { current: null },
            refreshQueue: () => undefined,
            adoptStoredPlaybackSettings: vi.fn(),
            setOutputVolume: (level: number) => levels.push(level),
            pause: () => {
              created.player = { ...created.player, status: 'paused' };
              created.rerender();
            },
          } as unknown as PlaybackControllerApi,
        };
        host = created;
        hosts.set(source.sessionId, host);
      }
      host.rerender = rerender;
      const current = host;
      useEffect(
        () => () => {
          current.mounted = false;
        },
        [current],
      );
      return host.player;
    },
  };
});

const { PlayerProvider, usePlayerContext } = await import('./player-provider');

let player: ReturnType<typeof usePlayerContext>;
function Probe() {
  player = usePlayerContext();
  return null;
}

function session(id: string): SessionSummary {
  return { id, status: 'active', title: id } as SessionSummary;
}

function host(id: string): FakeHost {
  return hosts.get(id)!;
}

/** What the controller reports changed, as its own render would publish it. */
function report(id: string, patch: Partial<PlaybackControllerApi>) {
  const target = host(id);
  act(() => {
    target.player = { ...target.player, ...patch };
    target.rerender();
  });
}

function level(id: string): number {
  return host(id).levels.at(-1)!;
}

function advance(ms: number) {
  act(() => vi.advanceTimersByTime(ms));
}

/** `outgoing` plays; `incoming` is engaged over it and starts playing. */
function handOff(outgoing: string, incoming: string) {
  act(() => player.engage(session(incoming), { autoplay: true }));
  report(incoming, { status: 'playing' });
  expect(player.playback?.source).toMatchObject({ session: { id: incoming } });
  expect(level(outgoing)).toBeGreaterThan(0);
}

beforeEach(() => {
  vi.useFakeTimers();
  hosts.clear();
  render(h(PlayerProvider, null, h(Probe)));
  act(() => player.engage(session('a'), { autoplay: true }));
  report('a', { status: 'playing' });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('a source handoff', () => {
  it('fades a source still fading in out from where it is when the next one takes over', () => {
    handOff('a', 'b');
    advance(2_500);
    const halfway = level('b');
    expect(halfway).toBeLessThan(0.9);

    act(() => player.engage(session('c'), { autoplay: true }));
    const writesBefore = host('b').levels.length;
    report('c', { status: 'playing' });
    advance(500);

    expect(Math.max(...host('b').levels.slice(writesBefore))).toBeLessThanOrEqual(halfway);
    expect(level('b')).toBeLessThan(halfway);
  });

  it('stops the outgoing source when the listener pauses mid-fade', () => {
    handOff('a', 'b');
    advance(1_000);

    act(() => player.playback!.player.pause());

    expect(host('a').mounted).toBe(false);
    expect(host('b').mounted).toBe(true);
  });

  it('takes over at its Play button when the browser refused its start', () => {
    act(() => player.engage(session('b'), { autoplay: true }));
    report('b', { status: 'ready', playIntentPending: false });

    expect(player.playback?.source).toMatchObject({ session: { id: 'b' } });
    expect(player.pending).toBeNull();
  });

  it('cuts hard after the listener turned Blend off while the source prepared', () => {
    act(() => player.engage(session('b'), { autoplay: true }));
    report('a', { blendEnabled: false });
    report('b', { status: 'playing' });

    expect(level('a')).toBe(0);
    expect(level('b')).toBe(1);
    expect(host('b').player.adoptStoredPlaybackSettings).toHaveBeenCalled();
  });

  it('plays under the Sleep Timer fade when the two overlap', () => {
    act(() => player.sleepTimer.start(5));
    advance(5 * 60_000 - 7_000);
    handOff('a', 'b');

    // 2.5 s into the 5 s handoff, 5.5 s into the 10 s sleep fade.
    advance(2_500);
    // Equal-power halfway (0.71) times the sleep fade 55 % in (0.65).
    expect(level('b')).toBeCloseTo(0.46, 1);
    expect(level('a')).toBeCloseTo(0.46, 1);

    // The handoff is over; the sleep fade still runs.
    advance(3_000);
    expect(level('b')).toBeCloseTo(0.23, 1);
  });
});

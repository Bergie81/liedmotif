// @vitest-environment jsdom

// A Start sets the vibe for up to a minute while the music before it plays on.
// When the Sleep Timer runs out in that time, the listener has gone to sleep:
// the new Session lands ready but quiet, never playing on its own.

import { createElement } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionSummary } from '@liedmotif/shared';

const controller = vi.hoisted(() => {
  const state = {
    status: 'playing',
    sessionStatus: 'active',
    blendSettled: true,
    blendEnabled: true,
    deckARef: { current: null },
    deckBRef: { current: null },
    refreshQueue: () => undefined,
    pause: () => {
      state.status = 'paused';
    },
    setOutputVolume: () => undefined,
  };
  return { state, autoplayByTitle: new Map<string, boolean>() };
});

vi.mock('./use-playback-controller', () => ({
  usePlaybackController: (
    _source: unknown,
    options: { sourceTitle: string; autoplay: boolean },
  ) => {
    controller.autoplayByTitle.set(options.sourceTitle, options.autoplay);
    return controller.state;
  },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));

const { PlayerProvider, usePlayerContext } = await import('./player-provider');
const { useHandOffStart } = await import('./use-hand-off-start');
const { cancelPendingStart } = await import('./session-handoff');

const before = { id: 'before', title: 'Before' } as SessionSummary;
const started = { id: 'started', title: 'Started' } as SessionSummary;

function renderPlayer() {
  let player!: ReturnType<typeof usePlayerContext>;
  let handOffStart!: ReturnType<typeof useHandOffStart>;
  function Probe() {
    player = usePlayerContext();
    handOffStart = useHandOffStart();
    return null;
  }
  render(createElement(PlayerProvider, null, createElement(Probe)));
  return { player: () => player, handOffStart: () => handOffStart };
}

describe('a Start landing after the Sleep Timer ran out', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    controller.state.status = 'playing';
    controller.autoplayByTitle.clear();
  });
  afterEach(() => {
    cleanup();
    cancelPendingStart();
    vi.useRealTimers();
  });

  it('lands quiet instead of playing on its own', async () => {
    const { player, handOffStart } = renderPlayer();
    act(() => player().engage(before, { autoplay: true }));
    act(() => player().sleepTimer.start(5));

    let land!: () => void;
    act(() => {
      handOffStart()(
        () =>
          new Promise((resolve) => {
            land = () => resolve({ ok: true, data: { session: started } } as never);
          }),
      );
    });
    await act(async () => vi.advanceTimersByTimeAsync(5 * 60_000));
    expect(controller.state.status).toBe('paused');

    await act(async () => land());

    expect(player().engagedSource).toMatchObject({ session: { id: 'started' } });
    expect(controller.autoplayByTitle.get('Started')).toBe(false);
  });

  it('plays on its own while the timer still runs', async () => {
    const { player, handOffStart } = renderPlayer();
    act(() => player().sleepTimer.start(5));

    act(() => {
      handOffStart()(() => Promise.resolve({ ok: true, data: { session: started } } as never));
    });
    await act(async () => vi.advanceTimersByTimeAsync(0));

    expect(controller.autoplayByTitle.get('Started')).toBe(true);
  });
});

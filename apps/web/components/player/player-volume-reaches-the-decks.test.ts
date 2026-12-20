// @vitest-environment jsdom

// The Player volume is the listener's level for the whole Player. What reaches
// the decks is the controller's output level (the fade handle the Session
// handoff and the Sleep Timer drive) times the volume gain, level². jsdom has
// no `AudioContext`, so most of these run on the sequential element path,
// where that gain rides element volume; one runs over a fake Web Audio graph,
// where it rides the master gain.
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  installFakeAudioGraph,
  mountScriptedPlayer,
  removeFakeAudioGraph,
  scriptedPlaylist,
  type ScriptedPlayer,
} from '@/tests/helpers/scripted-decks';
import { reportListening } from '@/lib/http/api-client';
import { setPlayerVolumeLevel, togglePlayerVolumeMute } from './player-volume';
import { useSleepTimer } from './use-sleep-timer';

vi.mock('@/lib/http/api-client', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    reportPlayback: vi.fn(),
    sendFeedback: vi.fn(async () => ({ ok: true, data: {} })),
    reportListening: vi.fn(async () => ({ ok: true, data: {} })),
    applyLoopLease: vi.fn(async () => ({ ok: true, data: { held: false } })),
    getPlaybackSettings: vi.fn(async () => ({
      ok: true,
      data: { blendEnabled: false, crossfadeSeconds: 6 },
    })),
    updatePlaybackSettings: vi.fn(async () => ({ ok: true, data: {} })),
  };
});

/** A Playlist playing its first Track on deck a. */
async function playing(): Promise<ScriptedPlayer> {
  const player = await mountScriptedPlayer(scriptedPlaylist(['t1', 't2', 't3']));
  await player.step(() => player.api().play());
  await player.step(() => player.decks.a.start());
  expect(player.api().status).toBe('playing');
  return player;
}

const setLevel = (level: number) =>
  act(() => {
    setPlayerVolumeLevel(level);
  });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  removeFakeAudioGraph();
  setPlayerVolumeLevel(1);
  vi.mocked(reportListening).mockClear();
});

describe('the Player volume on the decks', () => {
  it('sets both decks to level² before anything plays', async () => {
    const player = await mountScriptedPlayer(scriptedPlaylist(['t1']));

    setLevel(0.5);

    expect(player.decks.a.el.volume).toBe(0.25);
    expect(player.decks.b.el.volume).toBe(0.25);
  });

  it('re-applies to the playing Track at once', async () => {
    const player = await playing();
    expect(player.decks.a.el.volume).toBe(1);

    setLevel(0.8);

    expect(player.decks.a.el.volume).toBeCloseTo(0.64);
  });

  it('silences the decks while muted and brings the level back on unmute', async () => {
    const player = await playing();
    setLevel(0.6);

    act(() => togglePlayerVolumeMute());
    expect(player.decks.a.el.volume).toBe(0);
    expect(player.api().status).toBe('playing');

    act(() => togglePlayerVolumeMute());
    expect(player.decks.a.el.volume).toBeCloseTo(0.36);
  });

  it('reaches every mounted controller, a muted pending one staying silent', async () => {
    const audible = await mountScriptedPlayer(scriptedPlaylist(['t1']));
    const pending = await mountScriptedPlayer(scriptedPlaylist(['t2']), {
      mediaSessionEnabled: false,
      initialOutputVolume: 0,
    });

    setLevel(0.5);

    expect(audible.decks.a.el.volume).toBe(0.25);
    expect(pending.decks.a.el.volume).toBe(0);

    // The handoff's fade reset lands the incoming player on the listener's level.
    act(() => pending.api().setOutputVolume(1));
    expect(pending.decks.a.el.volume).toBe(0.25);
  });

  it('holds across a Track change', async () => {
    const player = await playing();
    setLevel(0.5);

    await player.step(() => player.decks.a.end(), { gap: true });
    const next = player.starting('t2');

    expect(next.el.volume).toBe(0.25);
  });
});

describe('listening time under the Player volume', () => {
  /** Plays t1 for `seconds` with the decks moving, then ends it; returns the
   * listening time reported for it. */
  async function listenedSeconds(seconds: number, silence: () => void): Promise<number> {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const player = await playing();
    act(() => silence());
    for (let second = 1; second <= seconds; second += 1) {
      act(() => {
        player.decks.a.tick(second);
        vi.advanceTimersByTime(1000);
      });
    }
    await player.step(() => player.decks.a.end(), { gap: true });
    const reports = vi
      .mocked(reportListening)
      .mock.calls.map(([report]) => report)
      .filter((report) => report.trackId === 't1');
    return Math.max(0, ...reports.map((report) => report.listenedMs)) / 1000;
  }

  it('counts the time the listener hears', async () => {
    expect(await listenedSeconds(6, () => setPlayerVolumeLevel(0.5))).toBeGreaterThanOrEqual(5);
  });

  it('does not count playback the listener muted in the app', async () => {
    expect(await listenedSeconds(6, () => togglePlayerVolumeMute())).toBeLessThan(2);
  });
});

describe('fades over the Player volume', () => {
  it('multiplies the handoff fade with the volume, and its reset lands on the listener’s level', async () => {
    const player = await playing();
    setLevel(0.5);

    act(() => player.api().setOutputVolume(0.5));
    expect(player.decks.a.el.volume).toBe(0.125);

    act(() => player.api().setOutputVolume(1));
    expect(player.decks.a.el.volume).toBe(0.25);
  });

  it('fades the Sleep Timer from the listener’s level and restores that level after the pause', async () => {
    const player = await playing();
    setLevel(0.5);
    vi.useFakeTimers();
    const timer = renderHook(() => useSleepTimer(() => [player.api()]));

    act(() => timer.result.current.start(5));
    act(() => vi.advanceTimersByTime(5 * 60_000 - 5_000));
    const midFade = player.decks.a.el.volume;
    expect(midFade).toBeGreaterThan(0);
    expect(midFade).toBeLessThan(0.25);

    act(() => vi.advanceTimersByTime(5_000));
    expect(player.api().status).toBe('paused');
    expect(player.decks.a.el.volume).toBe(0.25);
  });
});

describe('the Player volume over the audio graph', () => {
  it('rides the master gain in a smoothed step, the elements staying at unity', async () => {
    const graph = installFakeAudioGraph();
    const player = await playing();
    const el = player.decks.a.el;
    const full = graph.gain(el);

    setLevel(0.5);

    expect(graph.gain(el)).toBeCloseTo(full * 0.25);
    expect(graph.changes(el).at(-1)).toMatchObject({ kind: 'ramp', value: 0.25 });
    expect(el.volume).toBe(1);
  });
});

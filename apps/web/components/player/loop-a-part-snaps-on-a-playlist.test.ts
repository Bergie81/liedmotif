// @vitest-environment jsdom

// Loop a Part on a Playlist: the member's measured beat grid reaches the
// waveform, so the marks snap to it as they do on a Session. Without a grid
// the marks stand as drawn.

import { createElement } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BlendAnalysis, PlaylistMemberItem } from '@liedmotif/shared';
import { playlistTracksToPlayable } from './playlist-playable';
import { SectionLoopBar } from './section-loop-bar';

const WIDTH = 1000;
const DURATION = 100;

const GRID: BlendAnalysis = {
  version: 2,
  status: 'complete',
  bpm: 100,
  bpmSource: 'measured',
  bpmConfidence: 0.9,
  headBeatAnchorSeconds: 0.3,
  headBeatPeriodSeconds: 0.6,
  tailBeatAnchorSeconds: null,
  tailBeatPeriodSeconds: null,
  integratedLufs: -13,
  truePeakDb: -1.5,
};

function member(blendAnalysis: BlendAnalysis | null): PlaylistMemberItem {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    title: 'Glass Horizon',
    generatedArtistName: 'Liedmotif',
    status: 'ready',
    durationSeconds: DURATION,
    coverImageId: null,
    audioUrl: '/api/audio/00000000-0000-4000-8000-000000000001',
    savedAt: '2026-07-23T10:00:00.000Z',
    favoritedAt: null,
    inCuratedPlaylist: false,
    dislikedAt: null,
    genreTags: [],
    vocalMode: 'instrumental',
    hasLyrics: false,
    downloadable: true,
    position: 0,
    originSessionTitle: null,
    owner: null,
    blendAnalysis,
  };
}

/** Draw a loop from 10 s to 30 s on the member's waveform; returns the region set. */
function markTenToThirty(item: PlaylistMemberItem) {
  const [track] = playlistTracksToPlayable([item]);
  const onSetLoop = vi.fn();
  const view = render(
    createElement(SectionLoopBar, {
      tool: { phase: 'ready', bars: [0.5, 1], durationSeconds: DURATION, region: null },
      onSetLoop,
      onClearLoop: () => undefined,
      track: track!,
      trackNumber: 1,
      trackCount: 1,
      getPlaybackSample: () => ({
        positionSeconds: 40,
        durationSeconds: DURATION,
        playbackRate: 1,
      }),
      seekTo: () => undefined,
      staged: null,
    }),
  );
  const surface = view.getByTestId('section-loop-surface');
  surface.setPointerCapture = () => undefined;
  surface.getBoundingClientRect = () =>
    ({ left: 0, width: WIDTH, right: WIDTH, top: 0, bottom: 48, height: 48 }) as DOMRect;
  const fire = (type: string, clientX: number) =>
    surface.dispatchEvent(new MouseEvent(type, { clientX, bubbles: true }));
  fire('pointerdown', 100);
  fire('pointermove', 200);
  fire('pointerup', 300);
  expect(onSetLoop).toHaveBeenCalledTimes(1);
  return onSetLoop.mock.calls[0]![0] as { startSeconds: number; endSeconds: number };
}

afterEach(cleanup);

describe('Loop a Part on a Playlist', () => {
  it("snaps the marks to the member's beat grid", () => {
    const region = markTenToThirty(member(GRID));
    // Beat 16 of a 0.6 s grid anchored at 0.3 s, then 33 whole beats.
    expect(region.startSeconds).toBeCloseTo(9.9, 9);
    expect(region.endSeconds).toBeCloseTo(29.7, 9);
  });

  it('keeps the marks as drawn when the member has no analysis', () => {
    expect(markTenToThirty(member(null))).toEqual({ startSeconds: 10, endSeconds: 30 });
  });

  it('keeps the marks as drawn when the tempo confidence is too low', () => {
    const region = markTenToThirty(member({ ...GRID, bpmConfidence: 0.5 }));
    expect(region).toEqual({ startSeconds: 10, endSeconds: 30 });
  });
});

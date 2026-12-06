// @vitest-environment jsdom

// A Shared reference — another owner's Track the listener saved into their own
// Playlist — plays there with the owner's acts on the Track absent, as on a
// Lounge Playlist: renaming, downloading and deleting it are its owner's.
// Dropping it from the listener's own Playlist stays theirs.

import { createElement as h, type ReactNode } from 'react';
import type { PlaylistMemberItem, PlaylistSummaryItem } from '@liedmotif/shared';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { AppChromeContext, type AppChromeContextValue } from '@/components/app-chrome-context';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  initialPlaybackControllerState,
  type PlaybackControllerApi,
} from './playback-controller-api';
import type { LivePlayback } from './player-provider';
import { playlistTracksToPlayable } from './playlist-playable';
import { PlaylistNowPlaying } from './playlist-now-playing';

vi.mock('./player-provider', () => ({
  usePlayerContext: () => ({
    engage: vi.fn(),
    engagePlaylist: vi.fn(),
    release: vi.fn(),
    beginOtherMusic: vi.fn(),
    sleepTimer: { endsAt: null, start: vi.fn(), cancel: vi.fn() },
  }),
  usePlayerActions: () => ({}),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
// Lazily loaded and needs the app shell: left real, it throws whenever its import
// settles before the test ends.
vi.mock('./session-cover-sheet', () => ({ SessionCoverSheet: () => null }));

beforeAll(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.stubGlobal('fetch', () => new Promise(() => undefined));
});

afterEach(cleanup);

const TIMESTAMP = '2026-11-07T10:00:00.000Z';

const OWN_PLAYLIST: PlaylistSummaryItem = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Focus Nights',
  kind: 'user',
  listedInPlaylists: true,
  trackCount: 1,
  totalDurationSeconds: 180,
  downloadableTrackCount: 0,
  coverImageId: null,
  mosaicCoverImageIds: [],
  soleMemberTrackCount: 0,
  soleMemberDeletedTrackCount: 0,
  containsTrack: null,
  sharedAt: null,
  pinnedAt: null,
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

function member(owner: PlaylistMemberItem['owner']): PlaylistMemberItem {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    title: 'Night Drive',
    generatedArtistName: 'Liedmotif',
    status: 'ready',
    durationSeconds: 180,
    coverImageId: null,
    audioUrl: '/api/audio/00000000-0000-4000-8000-000000000001',
    savedAt: TIMESTAMP,
    favoritedAt: null,
    inCuratedPlaylist: true,
    dislikedAt: null,
    genreTags: [],
    vocalMode: 'instrumental',
    hasLyrics: false,
    downloadable: owner === null,
    position: 0,
    originSessionTitle: 'Late Shift',
    owner,
    blendAnalysis: null,
  };
}

const ANOTHER_OWNER = { name: 'Mara', artistName: 'Mara Vale', imageUrl: null };

const CHROME: AppChromeContextValue = {
  listener: { name: 'Thomas', email: 'thomas@example.com', artistName: null, imageUrl: null },
  viewerRole: 'admin',
  ownVoiceOffered: false,
  llmConfigured: false,
  themeMode: 'night',
  onToggleThemeMode: () => {},
  updateDotShown: false,
  fetchChrome: () => new Promise(() => undefined),
};

function AppShell({ children }: { children?: ReactNode }) {
  return h(TooltipProvider, null, h(AppChromeContext.Provider, { value: CHROME }, children));
}

/** Play the Playlist the way the player does: its members projected for the transport. */
function playOwnPlaylist(items: PlaylistMemberItem[]) {
  const player = {
    ...initialPlaybackControllerState(),
    status: 'playing',
    currentTrack: playlistTracksToPlayable(items)[0],
    getPlaybackSample: () => ({ positionSeconds: 12, durationSeconds: 180, playbackRate: 1 }),
    peekNeighbors: () => ({ next: null, previous: null }),
  } as unknown as PlaybackControllerApi;
  const playback: LivePlayback = {
    source: { kind: 'playlist', playlist: OWN_PLAYLIST, items, startTrackId: null, foreign: false },
    session: null,
    player,
    coldStartBeganAt: TIMESTAMP,
  };
  render(h(PlaylistNowPlaying, { playback, playlist: OWN_PLAYLIST }), { wrapper: AppShell });
}

function openOptions() {
  fireEvent.click(screen.getAllByRole('button', { name: 'Playlist and Track Options' })[0]!);
  return within(screen.getByRole('dialog'));
}

it('offers no Rename, Download or Delete for another owner’s Track in the listener’s own Playlist', () => {
  playOwnPlaylist([member(ANOTHER_OWNER)]);

  const options = openOptions();

  expect(options.queryByText('Rename Track')).toBeNull();
  expect(options.queryByText('Download Track')).toBeNull();
  expect(options.queryByText('Delete Track')).toBeNull();
  expect(options.getByTestId('player-remove-from-playlist')).toBeTruthy();
  expect(options.getByText('Rename Playlist')).toBeTruthy();
});

it('keeps every Track act for the listener’s own Track', () => {
  playOwnPlaylist([member(null)]);

  const options = openOptions();

  expect(options.getByText('Rename Track')).toBeTruthy();
  expect(options.getByText('Download Track')).toBeTruthy();
  expect(options.getByText('Delete Track')).toBeTruthy();
});

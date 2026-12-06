// @vitest-environment jsdom

// Clear History is an action: a failure says so in a toast and leaves the
// figures on screen, never an inline error whose Try again would only reload
// them.

import { createElement as h } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ListeningStatsData } from '@liedmotif/shared';
import { clearListeningHistory } from '@/lib/http/api-client';
import { shownToasts, toast } from '@/lib/toast';
import type { RangedRead } from './use-ranged-read';
import { YourStats } from './your-stats';

vi.mock('@/lib/http/api-client', () => ({
  clearListeningHistory: vi.fn(async () => ({ ok: false, status: 0, message: 'offline' })),
}));
vi.mock('./most-played', () => ({ MostPlayed: () => null }));
vi.mock('./stats-charts', () => ({
  DailyListeningChart: () => null,
  GenreDial: () => null,
  PartsRing: () => null,
}));

afterEach(() => {
  cleanup();
  toast.dismiss();
  vi.clearAllMocks();
});

const stats: ListeningStatsData = {
  range: '30d',
  timezone: 'UTC',
  from: null,
  listenedMs: 47 * 60_000,
  qualifyingPlays: 3,
  uniqueTracks: 2,
  topTracks: [],
  topGenres: [],
  daily: [],
  collectionStartedAt: '2026-09-20T09:30:00.000Z',
  rangePredatesCollection: false,
  generation: {
    generatedTracks: 0,
    historicalTracks: 0,
    storageFailures: 0,
    failedAttempts: 0,
    neverHeardTracks: 0,
    unknownCoverageTracks: 0,
  },
};

it('reports a failed clear as an error toast and keeps the figures', async () => {
  const load = vi.fn(async () => undefined);
  const read = {
    data: stats,
    range: '30d',
    loading: false,
    error: null,
    load,
  } as unknown as RangedRead<ListeningStatsData>;
  render(h(YourStats, { read }));

  fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
  fireEvent.click(screen.getByRole('button', { name: 'Clear History' }));

  await waitFor(() =>
    expect(shownToasts()).toEqual([
      expect.objectContaining({
        tone: 'error',
        message: 'Your listening history could not be cleared.',
      }),
    ]),
  );
  expect(clearListeningHistory).toHaveBeenCalledTimes(1);
  expect(load).not.toHaveBeenCalled();
  expect(screen.getByText('47 min')).toBeTruthy();
});

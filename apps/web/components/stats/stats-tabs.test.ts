// @vitest-environment jsdom

// The period picker sits above both of the Admin's tabs, so it reads as one
// period for the whole page: choosing one must reach both tabs' figures, and
// switching tab must not change what the picker shows.

import { createElement as h } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CostComparisonData, ListeningStatsData } from '@liedmotif/shared';
import { fetchCostComparison, fetchListeningStats } from '@/lib/http/api-client';
import { StatsTabs } from './stats-tabs';

vi.mock('@/lib/http/api-client', () => ({
  fetchListeningStats: vi.fn(async (range: string) => ({
    ok: true,
    data: { range, from: null, timezone: 'UTC' },
  })),
  fetchCostComparison: vi.fn(async (range: string) => ({
    ok: true,
    data: { range, from: null, timezone: 'UTC' },
  })),
}));
vi.mock('./your-stats', () => ({ YourStats: () => null }));
vi.mock('./costs', () => ({ Costs: () => null }));

const period = { range: '30d', from: null, timezone: 'UTC' };
const listening = period as unknown as ListeningStatsData;
const costs = period as unknown as CostComparisonData;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('StatsTabs for the Admin', () => {
  it('applies a chosen period to both tabs and keeps it across a tab switch', async () => {
    render(h(StatsTabs, { listening, costs }));

    fireEvent.click(screen.getByRole('button', { name: '7 Days' }));

    await waitFor(() => expect(fetchListeningStats).toHaveBeenCalledWith('7d'));
    expect(fetchCostComparison).toHaveBeenCalledWith('7d');

    // Radix selects a tab on mouse down, not on click.
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Costs' }), { button: 0 });

    expect(screen.getByRole('tab', { name: 'Costs' }).getAttribute('data-state')).toBe('active');
    expect(screen.getByRole('button', { name: '7 Days' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });
});

// The label names the period of the figures beneath it. While a new period
// loads, or after it failed, those figures are not on screen, so neither is
// their label: it must never name another period than the picker.
describe('StatsTabs period label', () => {
  const LABEL = 'All Time · UTC';

  it('leaves while a new period loads and names it once it lands', async () => {
    let land: (value: unknown) => void = () => {};
    vi.mocked(fetchListeningStats).mockReturnValueOnce(
      new Promise((resolve) => (land = resolve)) as never,
    );
    render(h(StatsTabs, { listening, costs: null }));
    expect(screen.getByText(LABEL)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '7 Days' }));
    expect(screen.queryByText(LABEL)).toBeNull();

    land({ ok: true, data: { range: '7d', from: '2026-11-29T00:00:00.000Z', timezone: 'UTC' } });
    await waitFor(() => expect(screen.getByText('Since 29 Nov 2026 · UTC')).toBeTruthy());
    expect(screen.queryByText(LABEL)).toBeNull();
  });

  it('stays away after a failed load', async () => {
    vi.mocked(fetchListeningStats).mockResolvedValueOnce({ ok: false } as never);
    render(h(StatsTabs, { listening, costs: null }));

    fireEvent.click(screen.getByRole('button', { name: '7 Days' }));

    // The figures (and their error) are stubbed out, so settle the load itself.
    await act(async () => {});
    expect(fetchListeningStats).toHaveBeenCalledWith('7d');
    expect(screen.queryByText(LABEL)).toBeNull();
  });
});

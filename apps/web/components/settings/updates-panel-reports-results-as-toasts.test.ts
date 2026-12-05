// @vitest-environment jsdom

// Check now and saving the update preference report what happened as a toast;
// whether the Instance is up to date, or could not check, stays on the page as
// a state.

import { createElement as h } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { UpdatesOverview } from '@liedmotif/shared';
import { afterEach, expect, it, vi } from 'vitest';
import { shownToasts, toast } from '@/lib/toast';
import { UpdatesPanel } from './updates-panel';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  toast.dismiss();
});

function overview(patch: Partial<UpdatesOverview> = {}): UpdatesOverview {
  return {
    runningVersion: '0.1.1',
    check: { newestVersion: null, checkedAt: null, failedAt: null },
    preference: 'notify',
    timezone: 'UTC',
    updateAvailable: false,
    noticeShown: false,
    checkFailed: false,
    releaseNotesUrl: null,
    ...patch,
  };
}

const newer = overview({
  check: { newestVersion: '0.2.0', checkedAt: '2026-12-05T08:00:00Z', failedAt: null },
  updateAvailable: true,
  noticeShown: true,
  releaseNotesUrl: 'https://github.com/bergie81/liedmotif/releases/tag/v0.2.0',
});

/** Check now answers `answer`; a read answers with `current`. */
function serve(current: UpdatesOverview, answer: Response) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) =>
      (init?.method ?? 'GET') === 'GET' ? Response.json({ ok: true, data: current }) : answer,
    ),
  );
}

const checkNow = () => screen.getByRole('button', { name: 'Check Now' });

it('reports a check that could not reach GitHub, and shows it as a state', async () => {
  const failed = overview({
    check: { newestVersion: null, checkedAt: null, failedAt: '2026-12-05T08:00:00Z' },
    checkFailed: true,
  });
  serve(
    failed,
    Response.json(
      { ok: false, error: { message: 'Could not reach GitHub. Try again later.' } },
      { status: 502 },
    ),
  );
  render(h(UpdatesPanel, { initial: overview() }));

  fireEvent.click(checkNow());

  await waitFor(() =>
    expect(shownToasts()).toEqual([
      expect.objectContaining({
        tone: 'error',
        message: 'Could not reach GitHub. Try again later.',
      }),
    ]),
  );
  expect(await screen.findByText(/could not check/i)).toBeTruthy();
});

it('shows a newer release with the update commands once Check now finds it', async () => {
  serve(newer, Response.json({ ok: true, data: newer }));
  render(h(UpdatesPanel, { initial: overview() }));
  expect(screen.queryByText(/releases\/latest\/download\/install\.sh/)).toBeNull();

  fireEvent.click(checkNow());

  await waitFor(() =>
    expect(shownToasts()).toEqual([
      expect.objectContaining({ tone: 'info', message: 'Liedmotif 0.2.0 is available.' }),
    ]),
  );
  expect(screen.getAllByText(/releases\/latest\/download\/install\.sh/).length).toBeGreaterThan(0);
  expect(screen.getByRole('link', { name: /release notes/i }).getAttribute('href')).toBe(
    'https://github.com/bergie81/liedmotif/releases/tag/v0.2.0',
  );
});

it('says the Instance is up to date after a check that finds nothing newer', async () => {
  const current = overview({
    check: { newestVersion: '0.1.1', checkedAt: '2026-12-05T08:00:00Z', failedAt: null },
    releaseNotesUrl: 'https://github.com/bergie81/liedmotif/releases/tag/v0.1.1',
  });
  serve(current, Response.json({ ok: true, data: current }));
  render(h(UpdatesPanel, { initial: overview() }));

  fireEvent.click(checkNow());

  await waitFor(() =>
    expect(shownToasts()).toEqual([
      expect.objectContaining({ tone: 'success', message: 'Liedmotif is up to date.' }),
    ]),
  );
});

const choice = (name: string) => screen.getByRole('button', { name });

it('saves the update preference and reports it as a toast', async () => {
  const off = overview({ preference: 'off' });
  const fetch = vi.fn(async () => Response.json({ ok: true, data: off }));
  vi.stubGlobal('fetch', fetch);
  render(h(UpdatesPanel, { initial: overview() }));
  expect(choice('Notify me').getAttribute('aria-pressed')).toBe('true');

  fireEvent.click(choice('Off'));

  await waitFor(() =>
    expect(shownToasts()).toEqual([
      expect.objectContaining({ tone: 'success', message: 'Update checks turned off.' }),
    ]),
  );
  expect(choice('Off').getAttribute('aria-pressed')).toBe('true');
  const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe('/api/settings/updates');
  expect(init.method).toBe('PUT');
  expect(JSON.parse(String(init.body))).toEqual({ preference: 'off' });
});

it('keeps the saved preference when saving fails, and reports the failure as a toast', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json(
        { ok: false, error: { message: 'Invalid update preference.' } },
        { status: 400 },
      ),
    ),
  );
  render(h(UpdatesPanel, { initial: overview() }));

  fireEvent.click(choice('Off'));

  await waitFor(() =>
    expect(shownToasts()).toEqual([
      expect.objectContaining({ tone: 'error', message: 'Invalid update preference.' }),
    ]),
  );
  expect(choice('Notify me').getAttribute('aria-pressed')).toBe('true');
});

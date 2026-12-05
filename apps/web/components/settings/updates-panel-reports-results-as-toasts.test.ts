// @vitest-environment jsdom

// Check now, saving the update preference and Update now report what happened
// as a toast; whether the Instance is up to date, or could not check, whether
// an update runs and how the last one ended stay on the page as states.

import { createElement as h } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { UpdatesOverview } from '@liedmotif/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { shownToasts, toast } from '@/lib/toast';
import { UpdatesPanel } from './updates-panel';

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  toast.dismiss();
  router.refresh.mockClear();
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
    helper: 'missing',
    helperSeenAt: null,
    offer: { updateNow: false, commands: false, running: false, lastAttempt: null },
    ...patch,
  };
}

const newer = overview({
  check: { newestVersion: '0.2.0', checkedAt: '2026-12-05T08:00:00Z', failedAt: null },
  updateAvailable: true,
  noticeShown: true,
  releaseNotesUrl: 'https://github.com/bergie81/liedmotif/releases/tag/v0.2.0',
  offer: { updateNow: false, commands: true, running: false, lastAttempt: null },
});

/** Check now answers with `checked`. */
function serve(checked: UpdatesOverview) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ ok: true, data: checked })),
  );
}

const checkNow = () => screen.getByRole('button', { name: 'Check Now' });

it('reports a check that could not reach GitHub, and shows it as a state', async () => {
  const failed = overview({
    check: { newestVersion: null, checkedAt: null, failedAt: '2026-12-05T08:00:00Z' },
    checkFailed: true,
  });
  serve(failed);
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
  serve(newer);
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
  serve(current);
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

it('re-reads the app shell after Check now, so the Settings dot shows the new answer', async () => {
  serve(newer);
  render(h(UpdatesPanel, { initial: overview() }));

  fireEvent.click(checkNow());

  await waitFor(() => expect(router.refresh).toHaveBeenCalled());
});

it('keeps a preference saved while Check now was still waiting for GitHub', async () => {
  let answerCheck: (response: Response) => void = () => {};
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) =>
      url === '/api/settings/updates/check'
        ? new Promise<Response>((resolve) => (answerCheck = resolve))
        : Promise.resolve(Response.json({ ok: true, data: overview({ preference: 'off' }) })),
    ),
  );
  render(h(UpdatesPanel, { initial: overview() }));

  fireEvent.click(checkNow());
  fireEvent.click(choice('Off'));
  await waitFor(() => expect(choice('Off').getAttribute('aria-pressed')).toBe('true'));
  answerCheck(Response.json({ ok: true, data: newer }));

  await waitFor(() =>
    expect(shownToasts()).toContainEqual(
      expect.objectContaining({ message: 'Liedmotif 0.2.0 is available.' }),
    ),
  );
  expect(choice('Off').getAttribute('aria-pressed')).toBe('true');
});

it('says whether the update helper reports, and that updates run with the command when it does not', () => {
  const { unmount } = render(h(UpdatesPanel, { initial: overview() }));
  expect(screen.getByText(/not installed/i)).toBeTruthy();
  expect(screen.getByText(/updates run with the installer command/i)).toBeTruthy();
  unmount();

  render(
    h(UpdatesPanel, {
      initial: overview({ helper: 'silent', helperSeenAt: '2026-12-05T08:00:00Z' }),
    }),
  );
  expect(screen.getByText(/not reporting/i)).toBeTruthy();
  expect(screen.getByText(/5 Dec 2026, 08:00/)).toBeTruthy();
  cleanup();

  render(
    h(UpdatesPanel, {
      initial: overview({ helper: 'present', helperSeenAt: '2026-12-05T08:00:00Z' }),
    }),
  );
  expect(screen.getByText(/^reporting$/i)).toBeTruthy();
  expect(screen.queryByText(/updates run with the installer command/i)).toBeNull();
});

const reporting = { helper: 'present', helperSeenAt: '2026-12-05T08:00:00Z' } as const;

it('offers Install automatically only while the update helper reports', () => {
  const { unmount } = render(h(UpdatesPanel, { initial: overview() }));
  expect(screen.queryByRole('button', { name: 'Install automatically' })).toBeNull();
  unmount();

  render(h(UpdatesPanel, { initial: overview(reporting) }));
  expect(choice('Install automatically').getAttribute('aria-pressed')).toBe('false');
});

it('keeps Install automatically shown while it is on, and warns that a failed database update stops the instance', () => {
  render(
    h(UpdatesPanel, {
      initial: overview({
        preference: 'automatic',
        helper: 'silent',
        helperSeenAt: '2026-12-05T08:00:00Z',
      }),
    }),
  );
  expect(choice('Install automatically').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByText(/between 04:00 and 06:00/i)).toBeTruthy();
  expect(screen.getByText(/failed database update leaves the instance stopped/i)).toBeTruthy();
});

it('saves Install automatically and reports it as a toast', async () => {
  const automatic = overview({ ...reporting, preference: 'automatic' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ ok: true, data: automatic })),
  );
  render(h(UpdatesPanel, { initial: overview(reporting) }));

  fireEvent.click(choice('Install automatically'));

  await waitFor(() =>
    expect(shownToasts()).toEqual([
      expect.objectContaining({ tone: 'success', message: 'Automatic updates turned on.' }),
    ]),
  );
  expect(choice('Install automatically').getAttribute('aria-pressed')).toBe('true');
});
const offered = overview({
  ...newer,
  ...reporting,
  offer: { updateNow: true, commands: false, running: false, lastAttempt: null },
});
const running = overview({
  ...newer,
  ...reporting,
  offer: { updateNow: false, commands: false, running: true, lastAttempt: null },
});

function stubLocation() {
  const reload = vi.fn();
  vi.stubGlobal('location', { ...window.location, reload });
  return reload;
}

it('asks to confirm Update now, then reports the request as a toast and shows the update running', async () => {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({ ok: true, data: running }),
  );
  vi.stubGlobal('fetch', fetch);
  render(h(UpdatesPanel, { initial: offered }));
  expect(screen.queryByText(/releases\/latest\/download\/install\.sh/)).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Update Now' }));
  const dialog = await screen.findByTestId('confirm-dialog');
  expect(dialog.textContent).toMatch(/music stops for about a minute for everybody/i);
  expect(dialog.textContent).toMatch(/backup is made first/i);
  expect(fetch).not.toHaveBeenCalled();

  fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));

  await waitFor(() =>
    expect(shownToasts()).toEqual([
      expect.objectContaining({ tone: 'success', message: 'Update requested.' }),
    ]),
  );
  expect(fetch.mock.calls[0]![0]).toBe('/api/settings/updates/run');
  expect(fetch.mock.calls[0]![1]?.method).toBe('POST');
  expect(screen.getByText(/an update is running/i)).toBeTruthy();
  expect(screen.getByText(/goes offline/i)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Update Now' })).toBeNull();
});

it('reports a refused Update now as a toast and shows the update that runs', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url === '/api/settings/updates/run'
        ? Response.json(
            { ok: false, error: { code: 'conflict', message: 'An update is already running.' } },
            { status: 409 },
          )
        : Response.json({ ok: true, data: running }),
    ),
  );
  render(h(UpdatesPanel, { initial: offered }));

  fireEvent.click(screen.getByRole('button', { name: 'Update Now' }));
  fireEvent.click(await screen.findByTestId('confirm-dialog-confirm'));

  await waitFor(() =>
    expect(shownToasts()).toEqual([
      expect.objectContaining({ tone: 'error', message: 'An update is already running.' }),
    ]),
  );
  expect(await screen.findByText(/an update is running/i)).toBeTruthy();
});

it('keeps polling while the app does not answer, and reloads once it answers with the new version', async () => {
  vi.useFakeTimers();
  const reload = stubLocation();
  const answers: (() => Response)[] = [
    () => Response.json({ ok: true, data: running }),
    () => {
      throw new TypeError('fetch failed');
    },
    () => new Response('Bad Gateway', { status: 502 }),
    () => Response.json({ ok: true, data: { ...running, runningVersion: '0.2.0' } }),
  ];
  // The app's own connection probe asks too; only the page's asks are counted.
  const asks = vi.fn(async () => answers.shift()!());
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => (url === '/api/settings/updates' ? asks() : new Response())),
  );
  render(h(UpdatesPanel, { initial: running }));

  for (let i = 0; i < 3; i++) await act(() => vi.advanceTimersByTimeAsync(5_000));
  expect(asks).toHaveBeenCalledTimes(3);
  expect(reload).not.toHaveBeenCalled();
  expect(screen.getByText(/an update is running/i)).toBeTruthy();

  await act(() => vi.advanceTimersByTimeAsync(5_000));
  expect(asks).toHaveBeenCalledTimes(4);
  expect(reload).toHaveBeenCalledTimes(1);
  expect(shownToasts()).toEqual([]);
});

it('neither reloads nor polls on after the page closes while a poll is still waiting', async () => {
  vi.useFakeTimers();
  const reload = stubLocation();
  let answer: (response: Response) => void = () => {};
  const asks = vi.fn(
    (_url: string, init?: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        answer = resolve;
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        );
      }),
  );
  vi.stubGlobal('fetch', asks);
  const { unmount } = render(h(UpdatesPanel, { initial: running }));

  await act(() => vi.advanceTimersByTimeAsync(5_000));
  expect(asks).toHaveBeenCalledTimes(1);
  unmount();
  answer(Response.json({ ok: true, data: { ...running, runningVersion: '0.2.0' } }));
  await act(() => vi.advanceTimersByTimeAsync(30_000));

  expect(asks).toHaveBeenCalledTimes(1);
  expect(reload).not.toHaveBeenCalled();
});

it('shows how an update ended once the polled attempt ends without a new version, and stops polling', async () => {
  vi.useFakeTimers();
  const reload = stubLocation();
  const ended = overview({
    ...offered,
    offer: {
      updateNow: true,
      commands: false,
      running: false,
      lastAttempt: {
        startedAt: '2026-12-05T09:00:00.000Z',
        finishedAt: '2026-12-05T09:03:00.000Z',
        result: 'backup-failed',
        fromVersion: '0.1.1',
        toVersion: '0.2.0',
      },
    },
  });
  const fetch = vi.fn(async () => Response.json({ ok: true, data: ended }));
  vi.stubGlobal('fetch', fetch);
  render(h(UpdatesPanel, { initial: running }));

  await act(() => vi.advanceTimersByTimeAsync(5_000));
  await act(() => vi.advanceTimersByTimeAsync(30_000));

  expect(fetch).toHaveBeenCalledTimes(1);
  expect(reload).not.toHaveBeenCalled();
  expect(screen.getByText(/the backup failed/i)).toBeTruthy();
  expect(shownToasts()).toEqual([]);
});

describe('the last update', () => {
  const attempt = {
    startedAt: '2026-12-05T09:00:00.000Z',
    finishedAt: '2026-12-05T09:03:00.000Z',
    fromVersion: '0.1.1',
    toVersion: '0.2.0',
  };
  function ended(result: 'updated' | 'up-to-date' | 'backup-failed' | 'update-failed') {
    return overview({
      ...reporting,
      offer: {
        updateNow: false,
        commands: false,
        running: false,
        lastAttempt: { ...attempt, result },
      },
    });
  }

  it('says which version it updated to, and when', () => {
    render(h(UpdatesPanel, { initial: ended('updated') }));
    expect(screen.getByText(/updated to 0\.2\.0/i)).toBeTruthy();
    expect(screen.getAllByText(/5 Dec 2026, 09:03/).length).toBeGreaterThan(0);
  });

  it('says the backup failed, with a link to Backups', () => {
    render(h(UpdatesPanel, { initial: ended('backup-failed') }));
    expect(screen.getByText(/the backup failed/i)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Backups' }).getAttribute('href')).toBe(
      '/settings/backups',
    );
  });

  it('says the update did not go through and the old version still runs, with the update guide', () => {
    render(h(UpdatesPanel, { initial: ended('update-failed') }));
    expect(screen.getByText(/did not go through/i).textContent).toMatch(/0\.1\.1 still runs/);
    expect(screen.getByRole('link', { name: /update guide/i }).getAttribute('href')).toMatch(
      /\/docs\/updates/,
    );
  });
});

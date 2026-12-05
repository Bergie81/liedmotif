// @vitest-environment jsdom

// Closing the Update notice stores the version and re-reads the start screen,
// so a cached copy replayed on back-navigation never shows it again.

import { createElement as h } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { shownToasts, toast } from '@/lib/toast';
import { UpdateNotice } from './update-notice';

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  toast.dismiss();
  router.refresh.mockClear();
});

const close = () => screen.getByRole('button', { name: 'Close the update notice' });

it('stores the closed version and re-reads the start screen', async () => {
  const fetch = vi.fn(async () => Response.json({ ok: true, data: {} }));
  vi.stubGlobal('fetch', fetch);
  render(h(UpdateNotice, { version: '0.3.0' }));

  fireEvent.click(close());

  await waitFor(() => expect(router.refresh).toHaveBeenCalled());
  expect(screen.queryByText(/0\.3\.0 is available/)).toBeNull();
  const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe('/api/settings/updates/dismiss');
  expect(JSON.parse(String(init.body))).toEqual({ version: '0.3.0' });
});

it('shows the notice again and reports a failed close as a toast', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({ ok: false, error: { message: 'Could not close.' } }, { status: 500 }),
    ),
  );
  render(h(UpdateNotice, { version: '0.3.0' }));

  fireEvent.click(close());

  await waitFor(() =>
    expect(shownToasts()).toEqual([
      expect.objectContaining({ tone: 'error', message: 'Could not close.' }),
    ]),
  );
  expect(screen.getByText(/0\.3\.0 is available/)).toBeTruthy();
  expect(router.refresh).not.toHaveBeenCalled();
});

// @vitest-environment jsdom

import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SurpriseProposal } from '@liedmotif/shared';
import { AppChromeContext, type AppChromeContextValue } from '@/components/app-chrome-context';
import { shownToasts, toast } from '@/lib/toast';

const api = vi.hoisted(() => ({
  proposeSurprise: vi.fn(),
  dismissSurprise: vi.fn(),
  getPendingSurprise: vi.fn(),
}));
vi.mock('@/lib/http/api-client', () => api);
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const { SurpriseMe } = await import('./surprise-me');
const { CreationRefusalHost } = await import('./creation-blocked-dialog');
const { closeCreationRefusal } = await import('./creation-refusal');

const TIDE: SurpriseProposal = {
  id: '11111111-1111-4111-8111-111111111111',
  adventurous: false,
  title: 'Low Tide Radio',
  mood: 'hazy',
  genres: ['lofi', 'jazz'],
  energy: 'low',
  vocalMode: 'instrumental',
  voiceGender: null,
  language: null,
  skipProfile: false,
  edit: {
    prompt: 'Surprise me with an instrumental Lo-fi and Jazz session.',
    genres: ['lofi', 'jazz'],
    energy: 'low',
    vocal: 'instrumental',
    language: null,
    durationMinutes: 45,
  },
};
const EMBER: SurpriseProposal = {
  ...TIDE,
  id: '22222222-2222-4222-8222-222222222222',
  title: 'Ember Choir',
  vocalMode: 'vocal',
  voiceGender: 'female',
  language: 'German',
};

beforeEach(() => {
  api.proposeSurprise.mockReset();
  api.dismissSurprise.mockReset();
  api.getPendingSurprise.mockReset();
  onProposalChange.mockReset();
  onProposalReread.mockReset();
  onStart.mockReset();
});
afterEach(() => {
  act(() => closeCreationRefusal());
  cleanup();
  toast.dismiss();
});

const onProposalChange = vi.fn();
const onProposalReread = vi.fn();
const onStart = vi.fn();
const CHROME: AppChromeContextValue = {
  listener: { name: 'Test', email: 'test@example.test', artistName: null, imageUrl: null },
  viewerRole: 'admin',
  ownVoiceOffered: false,
  llmConfigured: false,
  themeMode: 'night',
  onToggleThemeMode: () => {},
  updateDotShown: false,
  fetchChrome: () => new Promise(() => {}),
};
const mount = (props: { skipProfile?: boolean; initialProposal?: SurpriseProposal | null } = {}) =>
  render(
    createElement(
      AppChromeContext.Provider,
      { value: CHROME },
      createElement(SurpriseMe, {
        skipProfile: false,
        starting: false,
        onProposalChange,
        onProposalReread,
        onStart,
        ...props,
      }),
      // The app shell's one blocked dialog, which a refused proposal opens.
      createElement(CreationRefusalHost),
    ),
  );

async function openModal() {
  fireEvent.click(screen.getByRole('button', { name: 'Surprise Me' }));
  return screen.findByRole('dialog');
}

const pressed = (dialog: HTMLElement, name: string) =>
  within(dialog).getByRole('button', { name }).getAttribute('aria-pressed');

describe('Surprise Me', () => {
  it('the dice opens the settings without spending anything', async () => {
    mount();
    const dialog = await openModal();
    expect(pressed(dialog, 'Familiar')).toBe('true');
    expect(pressed(dialog, 'Auto')).toBe('true');
    expect(pressed(dialog, 'Anything')).toBe('true');
    expect(api.proposeSurprise).not.toHaveBeenCalled();
  });

  it('finds a proposal with the chosen settings and previews it', async () => {
    api.proposeSurprise.mockResolvedValue({ ok: true, data: { proposal: EMBER } });
    mount({ skipProfile: true });
    const dialog = await openModal();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Adventurous' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'On the Road' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Vocals' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Find a Surprise' }));

    const preview = await screen.findByTestId('surprise-preview');
    expect(api.proposeSurprise).toHaveBeenCalledExactlyOnceWith(
      { adventurous: true, skipProfile: true, theme: 'travel', vocal: 'vocal', replaces: null },
      expect.any(AbortSignal),
    );
    expect(within(preview).getByText('Ember Choir')).toBeTruthy();
    expect(within(preview).getByText('Lo-fi, Jazz · hazy · Low energy')).toBeTruthy();
    expect(within(preview).getByText('Vocals · German · Female voice')).toBeTruthy();
    expect(onProposalChange).toHaveBeenCalledExactlyOnceWith(EMBER);
  });

  it('offers a language on Auto by default, for instrumental surprises too', async () => {
    mount();
    const dialog = await openModal();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Instrumental' }));
    const language = within(dialog).getByTestId('surprise-language');
    expect(language.textContent).toContain('Auto');
  });

  it('a song about me is always sung', async () => {
    mount();
    const dialog = await openModal();
    fireEvent.click(within(dialog).getByRole('button', { name: 'A Song About Me' }));
    const vocals = within(dialog).getByRole('button', { name: 'Vocals' });
    expect(vocals.getAttribute('aria-pressed')).toBe('true');
    expect(vocals.hasAttribute('disabled')).toBe(true);
  });

  it('opens on a proposal that was already pending, and starts it from the modal', async () => {
    mount({ initialProposal: TIDE });
    await openModal();
    const preview = screen.getByTestId('surprise-preview');
    expect(within(preview).getByText('Low Tide Radio')).toBeTruthy();
    expect(within(preview).getByText('Instrumental')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Start Session' }));
    expect(onStart).toHaveBeenCalledExactlyOnceWith(TIDE);
    expect(api.proposeSurprise).not.toHaveBeenCalled();
  });

  it('tries another from a suggestion made elsewhere with that suggestion’s adventurous setting', async () => {
    const wild: SurpriseProposal = {
      ...EMBER,
      id: '33333333-3333-4333-8333-333333333333',
      adventurous: true,
    };
    const { rerender } = mount({ initialProposal: TIDE });
    rerender(
      createElement(
        AppChromeContext.Provider,
        { value: CHROME },
        createElement(SurpriseMe, {
          skipProfile: false,
          starting: false,
          onProposalChange,
          onStart,
          initialProposal: wild,
        }),
      ),
    );
    api.proposeSurprise.mockResolvedValue({ ok: true, data: { proposal: EMBER } });
    await openModal();
    fireEvent.click(screen.getByRole('button', { name: 'Try Another' }));

    await waitFor(() => expect(api.proposeSurprise).toHaveBeenCalledOnce());
    expect(api.proposeSurprise.mock.calls[0]![0]).toMatchObject({
      adventurous: true,
      replaces: wild.id,
    });
  });

  /** Try another from TIDE, then Cancel while it is still out. */
  async function cancelTryAnother(reread: unknown) {
    let answer!: (value: unknown) => void;
    api.proposeSurprise.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    api.getPendingSurprise.mockResolvedValueOnce(reread);
    mount({ initialProposal: TIDE });
    const dialog = await openModal();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Try Another' }));
    expect(within(dialog).getByRole('progressbar')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    return answer;
  }

  it('Cancel closes the modal, drops the request and keeps what the server kept', async () => {
    const answer = await cancelTryAnother({ ok: true, data: { proposal: TIDE } });

    const signal = api.proposeSurprise.mock.calls[0]![1] as AbortSignal;
    expect(signal.aborted).toBe(true);
    // A late answer to a cancelled request changes nothing; only the re-read does.
    answer({ ok: true, data: { proposal: EMBER } });
    await waitFor(() => expect(api.getPendingSurprise).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve));
    expect(screen.queryByRole('dialog')).toBeNull();
    const reopened = await openModal();
    expect(within(reopened).getByText('Low Tide Radio')).toBeTruthy();
    expect(shownToasts()).toEqual([]);
    expect(onProposalChange).not.toHaveBeenCalled();
  });

  it('a late cancel leaves the modal holding the proposal the server kept', async () => {
    await cancelTryAnother({ ok: true, data: { proposal: EMBER } });
    await waitFor(() => expect(onProposalReread).toHaveBeenCalledExactlyOnceWith(EMBER));
    // The re-read updates the next opening; it never reopens the modal itself.
    expect(screen.queryByRole('dialog')).toBeNull();

    const reopened = await openModal();
    expect(within(reopened).getByText('Ember Choir')).toBeTruthy();
    api.proposeSurprise.mockReturnValueOnce(new Promise(() => {}));
    fireEvent.click(within(reopened).getByRole('button', { name: 'Try Another' }));
    expect(api.proposeSurprise.mock.calls.at(-1)![0]).toMatchObject({ replaces: EMBER.id });
    expect(onProposalChange).not.toHaveBeenCalled();
  });

  it('a cancel whose re-read finds nothing pending opens on the settings next time', async () => {
    await cancelTryAnother({ ok: true, data: { proposal: null } });
    await waitFor(() => expect(onProposalReread).toHaveBeenCalledExactlyOnceWith(null));

    const reopened = await openModal();
    expect(within(reopened).getByRole('button', { name: 'Find a Surprise' })).toBeTruthy();
    expect(within(reopened).queryByTestId('surprise-preview')).toBeNull();
  });

  it('a cancel whose re-read fails keeps the proposal it had', async () => {
    await cancelTryAnother({
      ok: false,
      error: {
        code: 'internal_error',
        message: 'Network error. Check your connection.',
        retryable: true,
      },
    });
    await waitFor(() => expect(api.getPendingSurprise).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve));

    const reopened = await openModal();
    expect(within(reopened).getByText('Low Tide Radio')).toBeTruthy();
    expect(onProposalReread).not.toHaveBeenCalled();
  });

  it('a Try another replaced elsewhere shows the current proposal instead of a dead end', async () => {
    api.proposeSurprise.mockResolvedValueOnce({
      ok: false,
      error: {
        code: 'conflict',
        message: 'This suggestion was replaced somewhere else. Reload to see the current one.',
        retryable: false,
      },
    });
    api.getPendingSurprise.mockResolvedValueOnce({ ok: true, data: { proposal: EMBER } });
    mount({ initialProposal: TIDE });
    const dialog = await openModal();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Try Another' }));

    expect(await within(dialog).findByText('Ember Choir')).toBeTruthy();
    expect(onProposalReread).toHaveBeenCalledExactlyOnceWith(EMBER);
    expect(onProposalChange).not.toHaveBeenCalled();
    expect(api.proposeSurprise).toHaveBeenCalledOnce();
    expect(shownToasts()).not.toContainEqual(
      expect.objectContaining({ message: expect.stringContaining('Reload') }),
    );
  });

  it('only Cancel ends the wait: Escape and clicking outside leave it running', async () => {
    api.proposeSurprise.mockReturnValue(new Promise(() => {}));
    mount();
    const dialog = await openModal();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Find a Surprise' }));
    expect(within(dialog).queryByRole('button', { name: 'Close' })).toBeNull();
    // Radix arms its outside-pointer listener on the next tick.
    await new Promise((resolve) => setTimeout(resolve));
    fireEvent.pointerDown(document.body);
    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.getByRole('progressbar')).toBeTruthy();
    const signal = api.proposeSurprise.mock.calls[0]![1] as AbortSignal;
    expect(signal.aborted).toBe(false);
  });

  it('still closes on Escape when no proposal is in flight', async () => {
    mount();
    await openModal();

    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('keeps the previous proposal when Try another fails', async () => {
    api.proposeSurprise.mockResolvedValue({
      ok: false,
      error: { code: 'provider_error', message: 'The text LLM did not answer.', retryable: true },
    });
    mount({ initialProposal: TIDE });
    const dialog = await openModal();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Try Another' }));

    await waitFor(() =>
      expect(shownToasts()).toEqual([
        expect.objectContaining({ tone: 'error', message: 'The text LLM did not answer.' }),
      ]),
    );
    expect(api.proposeSurprise).toHaveBeenCalledWith(
      expect.objectContaining({ replaces: TIDE.id }),
      expect.any(AbortSignal),
    );
    expect(screen.getByText('Low Tide Radio')).toBeTruthy();
  });

  it('clears a failed request once the next one starts', async () => {
    api.proposeSurprise.mockResolvedValueOnce({
      ok: false,
      error: { code: 'provider_error', message: 'The text LLM did not answer.', retryable: true },
    });
    api.proposeSurprise.mockReturnValueOnce(new Promise(() => {}));
    mount({ initialProposal: TIDE });
    const dialog = await openModal();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Try Another' }));
    await waitFor(() => expect(shownToasts()).toHaveLength(1));

    fireEvent.click(within(dialog).getByRole('button', { name: 'Try Another' }));

    expect(shownToasts()).toEqual([]);
  });

  it('a failed Dismiss keeps the proposal and says why', async () => {
    api.dismissSurprise.mockResolvedValue({
      ok: false,
      error: { code: 'internal', message: 'The server is away.', retryable: true },
    });
    mount({ initialProposal: TIDE });
    const dialog = await openModal();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Dismiss' }));

    await waitFor(() =>
      expect(shownToasts()).toEqual([
        expect.objectContaining({ tone: 'error', message: 'The server is away.' }),
      ]),
    );
    expect(within(dialog).getByText('Low Tide Radio')).toBeTruthy();
    expect(onProposalChange).not.toHaveBeenCalled();
  });

  it('explains missing headroom and points at existing music', async () => {
    api.proposeSurprise.mockResolvedValue({
      ok: false,
      error: {
        code: 'session_headroom_blocked',
        message: 'Today’s generation budget is used up.',
        retryable: false,
      },
    });
    mount();
    const dialog = await openModal();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Find a Surprise' }));

    const blocked = await screen.findByTestId('creation-blocked-dialog');
    expect(within(blocked).getByText('Not Enough Tracks Left to Start')).toBeTruthy();
    expect(within(blocked).getByText('Today’s generation budget is used up.')).toBeTruthy();
    expect(within(blocked).getByRole('button', { name: /Resume a Session/ })).toBeTruthy();
    expect(within(blocked).getByRole('button', { name: /Browse Library/ })).toBeTruthy();
  });

  it('dismisses the pending proposal and returns to the settings', async () => {
    api.dismissSurprise.mockResolvedValue({ ok: true, data: { dismissed: true } });
    mount({ initialProposal: TIDE });
    const dialog = await openModal();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Dismiss' }));

    await waitFor(() => expect(screen.queryByTestId('surprise-preview')).toBeNull());
    expect(api.dismissSurprise).toHaveBeenCalledWith(TIDE.id);
    expect(onProposalChange).toHaveBeenCalledExactlyOnceWith(null);
    expect(within(dialog).getByRole('button', { name: 'Find a Surprise' })).toBeTruthy();
  });
});

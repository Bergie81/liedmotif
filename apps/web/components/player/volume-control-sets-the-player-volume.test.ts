// @vitest-environment jsdom

// The speaker button in the Player header: its name and glyph read the level
// without opening anything, its popover sets it (mute, slider, percent), and
// the mouse wheel over either moves it in 5 % steps. Every change lands on the
// one shared Player volume the decks follow, and the level stays on this device
// across a reload; the mute does not.

import { act, createElement as h } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { getPlayerVolume, setPlayerVolumeLevel, togglePlayerVolumeMute } from './player-volume';
import { VolumeControl } from './volume-control';

beforeAll(() => {
  // Radix measures the popover and the slider thumb; jsdom has no layout observer.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  setPlayerVolumeLevel(1);
  localStorage.clear();
  vi.restoreAllMocks();
});

function mount() {
  render(h(TooltipProvider, null, h(VolumeControl)));
  return screen.getByTestId('player-volume');
}

const setLevel = (level: number) =>
  act(() => {
    setPlayerVolumeLevel(level);
  });

const lampLit = (button: HTMLElement) =>
  button.querySelector('svg')?.classList.contains('text-lamp') ?? false;

const glyph = (button: HTMLElement) =>
  [...(button.querySelector('svg')?.classList ?? [])].find((name) =>
    name.startsWith('lucide-volume'),
  );

function open(button: HTMLElement) {
  fireEvent.click(button);
  return screen.getByRole('dialog');
}

const shownPercent = () => screen.getByTestId('player-volume-percent').textContent;

describe('the volume button', () => {
  it('names the level in percent', () => {
    const button = mount();
    expect(button.getAttribute('aria-label')).toBe('Volume 100%');

    setLevel(0.4);
    expect(button.getAttribute('aria-label')).toBe('Volume 40%');
  });

  it('shows the level in its glyph and turns lamp-coloured when silent', () => {
    const button = mount();
    const cases: Array<[number, string]> = [
      [1, 'lucide-volume-2'],
      [0.67, 'lucide-volume-2'],
      [0.66, 'lucide-volume-1'],
      [0.34, 'lucide-volume-1'],
      [0.33, 'lucide-volume'],
      [0.01, 'lucide-volume'],
      [0, 'lucide-volume-x'],
    ];
    for (const [level, name] of cases) {
      setLevel(level);
      expect(glyph(button), `level ${level}`).toBe(name);
    }
    expect(lampLit(button)).toBe(true);

    setLevel(0.5);
    act(() => togglePlayerVolumeMute());
    expect(glyph(button)).toBe('lucide-volume-x');
    expect(lampLit(button)).toBe(true);
    expect(button.getAttribute('aria-label')).toBe('Volume 0%');

    act(() => togglePlayerVolumeMute());
    expect(lampLit(button)).toBe(false);
  });

  it('moves the level by 5 % per wheel step, up raises and down lowers', () => {
    const button = mount();
    setLevel(0.5);

    fireEvent.wheel(button, { deltaY: -100 });
    expect(getPlayerVolume().level).toBeCloseTo(0.55);
    fireEvent.wheel(button, { deltaY: 100 });
    fireEvent.wheel(button, { deltaY: 100 });
    expect(getPlayerVolume().level).toBeCloseTo(0.45);
    expect(button.getAttribute('aria-label')).toBe('Volume 45%');

    setLevel(1);
    fireEvent.wheel(button, { deltaY: -100 });
    expect(getPlayerVolume().level).toBe(1);
  });

  it('takes one step per 100 px of trackpad scroll, not one per event', () => {
    const button = mount();
    setLevel(0.5);

    for (let i = 0; i < 24; i += 1) fireEvent.wheel(button, { deltaY: 4 });
    expect(getPlayerVolume().level).toBe(0.5);

    fireEvent.wheel(button, { deltaY: 4 });
    expect(getPlayerVolume().level).toBeCloseTo(0.45);
  });

  it('takes one step per mouse notch reported in lines', () => {
    const button = mount();
    setLevel(0.5);

    fireEvent.wheel(button, { deltaY: 3, deltaMode: WheelEvent.DOM_DELTA_LINE });
    expect(getPlayerVolume().level).toBeCloseTo(0.45);
    fireEvent.wheel(button, { deltaY: -3, deltaMode: WheelEvent.DOM_DELTA_LINE });
    expect(getPlayerVolume().level).toBeCloseTo(0.5);
  });

  it('drops the leftover scroll when the direction turns', () => {
    const button = mount();
    setLevel(0.5);

    fireEvent.wheel(button, { deltaY: 80 });
    fireEvent.wheel(button, { deltaY: -80 });
    fireEvent.wheel(button, { deltaY: 80 });
    expect(getPlayerVolume().level).toBe(0.5);
  });
});

describe('the volume popover', () => {
  it('opens with the mute button, the slider and the level in percent, and closes on Escape', () => {
    const button = mount();
    setLevel(0.4);

    const popover = open(button);
    expect(shownPercent()).toBe('40%');
    expect(screen.getByRole('slider', { name: 'Volume' }).getAttribute('aria-valuenow')).toBe('40');
    const mute = screen.getByRole('button', { name: 'Mute' });
    expect(mute.getAttribute('aria-pressed')).toBe('false');

    fireEvent.keyDown(popover, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('moves the level by 1 % per arrow key on the slider', () => {
    open(mount());
    setLevel(0.5);
    const slider = screen.getByRole('slider', { name: 'Volume' });

    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(getPlayerVolume().level).toBeCloseTo(0.51);
    expect(shownPercent()).toBe('51%');

    fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    expect(getPlayerVolume().level).toBeCloseTo(0.49);
  });

  it('mutes, and unmute brings back the level from before', () => {
    open(mount());
    setLevel(0.4);

    fireEvent.click(screen.getByRole('button', { name: 'Mute' }));
    const unmute = screen.getByRole('button', { name: 'Unmute' });
    expect(unmute.getAttribute('aria-pressed')).toBe('true');
    expect(shownPercent()).toBe('0%');
    expect(screen.getByRole('slider', { name: 'Volume' }).getAttribute('aria-valuenow')).toBe('0');

    fireEvent.click(unmute);
    expect(screen.getByRole('button', { name: 'Mute' }).getAttribute('aria-pressed')).toBe('false');
    expect(shownPercent()).toBe('40%');
  });

  it('counts a level of 0 as muted, and unmute from there lands on 50 %', () => {
    open(mount());
    setLevel(0);

    const unmute = screen.getByRole('button', { name: 'Unmute' });
    expect(unmute.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(unmute);
    expect(shownPercent()).toBe('50%');
  });

  it('unmutes when the slider moves', () => {
    open(mount());
    setLevel(0.4);
    fireEvent.click(screen.getByRole('button', { name: 'Mute' }));

    fireEvent.keyDown(screen.getByRole('slider', { name: 'Volume' }), { key: 'ArrowRight' });

    expect(getPlayerVolume().muted).toBe(false);
    expect(screen.getByRole('button', { name: 'Mute' })).toBeTruthy();
  });

  it('keeps the level from before the mute when the wheel turns down while muted', () => {
    const popover = open(mount());
    setLevel(0.6);
    fireEvent.click(screen.getByRole('button', { name: 'Mute' }));

    fireEvent.wheel(popover, { deltaY: 100 });
    expect(shownPercent()).toBe('0%');

    fireEvent.click(screen.getByRole('button', { name: 'Unmute' }));
    expect(shownPercent()).toBe('60%');
  });

  it('takes wheel steps over the open popover too', () => {
    const popover = open(mount());
    setLevel(0.5);

    fireEvent.wheel(popover, { deltaY: -100 });

    expect(shownPercent()).toBe('55%');
  });
});

/** A reload: the Player volume and its control load again from this device. */
async function mountAfterReload() {
  vi.resetModules();
  const [{ TooltipProvider: FreshTooltipProvider }, { VolumeControl: FreshVolumeControl }, volume] =
    await Promise.all([
      import('@/components/ui/tooltip'),
      import('./volume-control'),
      import('./player-volume'),
    ]);
  render(h(FreshTooltipProvider, null, h(FreshVolumeControl)));
  return { button: screen.getByTestId('player-volume'), volume };
}

describe('the level on this device', () => {
  it('comes back after a reload', async () => {
    const first = mount();
    fireEvent.wheel(first, { deltaY: 100 });
    fireEvent.wheel(first, { deltaY: 100 });
    cleanup();

    const { button } = await mountAfterReload();

    expect(button.getAttribute('aria-label')).toBe('Volume 90%');
  });

  it('loads at 100 % when nothing valid is stored', async () => {
    for (const stored of [null, '', 'loud', '1.5', '-0.2', 'NaN']) {
      if (stored === null) localStorage.removeItem('liedmotif-player-volume');
      else localStorage.setItem('liedmotif-player-volume', stored);

      const { button } = await mountAfterReload();

      expect(button.getAttribute('aria-label'), `stored ${String(stored)}`).toBe('Volume 100%');
      cleanup();
    }
  });

  it('comes back silent when the kept level is 0', async () => {
    mount();
    setLevel(0);
    cleanup();

    const { button } = await mountAfterReload();

    expect(button.getAttribute('aria-label')).toBe('Volume 0%');
    expect(glyph(button)).toBe('lucide-volume-x');
    expect(lampLit(button)).toBe(true);
  });

  it('does not keep the mute: a muted Player reloads unmuted at its level', async () => {
    open(mount());
    setLevel(0.4);
    fireEvent.click(screen.getByRole('button', { name: 'Mute' }));
    cleanup();

    const { button, volume } = await mountAfterReload();

    expect(button.getAttribute('aria-label')).toBe('Volume 40%');
    expect(volume.getPlayerVolume()).toEqual({ level: 0.4, muted: false });
    expect(lampLit(button)).toBe(false);
  });

  it('keeps working on the in-memory level when storage cannot be reached', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Storage is blocked', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage is blocked', 'SecurityError');
    });

    const { button, volume } = await mountAfterReload();
    expect(button.getAttribute('aria-label')).toBe('Volume 100%');

    fireEvent.wheel(button, { deltaY: 100 });

    expect(volume.getPlayerVolume().level).toBeCloseTo(0.95);
    expect(button.getAttribute('aria-label')).toBe('Volume 95%');
  });
});

'use client';

// The Player volume's control in the player header: a speaker button whose
// glyph reads the level, opening a popover with mute, a slider and the level in
// percent. The mouse wheel over either moves the level. It needs no server, so
// it works the same offline.

import { Volume, Volume1, Volume2, VolumeX, type LucideIcon } from 'lucide-react';
import { iconButtonClass } from '@/components/ui/design-system';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Slider } from '@/components/ui/slider';
import { WithTooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/cn';
import {
  setPlayerVolumeLevel,
  shownPlayerVolumeLevel,
  stepPlayerVolume,
  togglePlayerVolumeMute,
  usePlayerVolume,
} from './player-volume';

function volumeGlyph(level: number): LucideIcon {
  if (level === 0) return VolumeX;
  if (level < 1 / 3) return Volume;
  if (level < 2 / 3) return Volume1;
  return Volume2;
}

/** Scroll distance per level step: one mouse notch. A trackpad swipe sends
 * dozens of small events, so counting events would sweep the whole range. */
const WHEEL_STEP_PX = 100;
/** Pixels per `deltaMode` unit (pixel, line, page); a line-mode notch is three lines. */
const WHEEL_MODE_PX = [1, WHEEL_STEP_PX / 3, WHEEL_STEP_PX];

/** A callback ref that turns scroll distance over the element into level steps.
 * The listener is not passive, so the page does not scroll under it. */
function wheelSteps(node: HTMLElement | null): (() => void) | undefined {
  if (!node) return;
  let scrolled = 0;
  const onWheel = (event: WheelEvent) => {
    if (event.deltaY === 0) return;
    event.preventDefault();
    const delta = event.deltaY * (WHEEL_MODE_PX[event.deltaMode] ?? 1);
    if (Math.sign(delta) !== Math.sign(scrolled)) scrolled = 0;
    scrolled += delta;
    while (Math.abs(scrolled) >= WHEEL_STEP_PX) {
      stepPlayerVolume(scrolled < 0 ? 1 : -1);
      scrolled -= Math.sign(scrolled) * WHEEL_STEP_PX;
    }
  };
  node.addEventListener('wheel', onWheel, { passive: false });
  return () => node.removeEventListener('wheel', onWheel);
}

export function VolumeControl() {
  const volume = usePlayerVolume();
  const level = shownPlayerVolumeLevel(volume);
  const percent = Math.round(level * 100);
  const silent = level === 0;
  const Glyph = volumeGlyph(level);

  return (
    <Popover>
      <WithTooltip label="Volume">
        <PopoverTrigger asChild>
          <button
            ref={wheelSteps}
            type="button"
            data-testid="player-volume"
            aria-label={`Volume ${percent}%`}
            className={cn(iconButtonClass, 'flex-none')}
          >
            <Glyph className={cn('h-[21px] w-[21px]', silent && 'text-lamp')} aria-hidden />
          </button>
        </PopoverTrigger>
      </WithTooltip>
      {/* Start-aligned under a button near the row's left edge; Radix shifts it
          back inside a phone's viewport when it would run off. */}
      <PopoverContent
        ref={wheelSteps}
        align="start"
        collisionPadding={12}
        aria-label="Volume"
        className="flex w-[248px] items-center gap-2 p-2"
      >
        <button
          type="button"
          aria-label={silent ? 'Unmute' : 'Mute'}
          aria-pressed={silent}
          onClick={togglePlayerVolumeMute}
          className={cn(iconButtonClass, 'h-9 w-9 flex-none aria-pressed:text-lamp')}
        >
          <VolumeX className="h-[18px] w-[18px]" aria-hidden />
        </button>
        <Slider
          aria-label="Volume"
          className="h-6 flex-1"
          min={0}
          max={100}
          step={1}
          value={[percent]}
          onValueChange={([next]) => {
            if (next !== undefined) setPlayerVolumeLevel(next / 100);
          }}
        />
        <span
          data-testid="player-volume-percent"
          className="w-[4ch] flex-none text-right font-mono text-[11px] tabular-nums text-muted"
        >
          {percent}%
        </span>
      </PopoverContent>
    </Popover>
  );
}

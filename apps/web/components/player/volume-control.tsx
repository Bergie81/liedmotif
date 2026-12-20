'use client';

// The Player volume's control in the player header: a speaker button whose
// glyph reads the level, opening a popover with mute, a slider and the level in
// percent. The mouse wheel over either moves the level. It needs no server, so
// it works the same offline.

import { useCallback } from 'react';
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

/** A callback ref that turns wheel steps over the element into level steps.
 * The listener is not passive, so the page does not scroll under it. */
function useWheelSteps() {
  return useCallback((node: HTMLElement | null) => {
    if (!node) return;
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY === 0) return;
      event.preventDefault();
      stepPlayerVolume(event.deltaY < 0 ? 1 : -1);
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, []);
}

export function VolumeControl() {
  const volume = usePlayerVolume();
  const level = shownPlayerVolumeLevel(volume);
  const percent = Math.round(level * 100);
  const silent = level === 0;
  const Glyph = volumeGlyph(level);
  const wheelSteps = useWheelSteps();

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

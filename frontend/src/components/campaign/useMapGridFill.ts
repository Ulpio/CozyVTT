// ============================================
// useMapGridFill
// What Create Map and Edit Map do with the grid read off the picture chosen:
// fill the numbers in when it is sure and the GM has not set them, offer it
// otherwise, and say which (MapGridNote).
// ============================================

import { useEffect, useRef, useState } from 'react';
import { api } from '@/services/api';
import type { Asset } from '@/types';
import { detectMapGrid, type MapPictureGrid } from '@/utils/detectMapGrid';
import type { GridReading } from '@/utils/mapGridReading';
import { squareHeight, withinMapLimits } from '@/utils/mapSize';

export interface GridNumbers {
  width: number;
  height: number;
  gridSize: number;
}

export type MapGridNoteState =
  | { kind: 'filled'; grid: GridReading; before: GridNumbers }
  | { kind: 'offer'; grid: GridReading }
  | { kind: 'squared'; height: number; before: GridNumbers }
  | { kind: 'none' };

interface MapGridFillOptions {
  open: boolean;
  /** The picture to read, or null for none, or for the one a map already has. */
  picture: Asset | null;
  numbers: GridNumbers;
  setNumbers: (numbers: GridNumbers) => void;
  /** False where the numbers may change only when the GM asks. */
  mayFill: boolean;
}

export function useMapGridFill(options: MapGridFillOptions) {
  const { open, picture } = options;
  const [isDetecting, setIsDetecting] = useState(false);
  const [note, setNote] = useState<MapGridNoteState | null>(null);
  // As they are when the picture has been read, not when it was chosen.
  const latest = useRef(options);
  latest.current = options;
  /** The GM has set the numbers for this picture. */
  const touched = useRef(false);
  const lastPicture = useRef<string | null>(null);

  useEffect(() => {
    if (open) return;
    touched.current = false;
    lastPicture.current = null;
  }, [open]);

  useEffect(() => {
    setNote(null);
    if (!picture) return;
    // Numbers set before any picture was chosen are for the first one.
    if (lastPicture.current && lastPicture.current !== picture.id) touched.current = false;
    lastPicture.current = picture.id;

    const settle = (found: MapPictureGrid | null) => {
      const { numbers, setNumbers, mayFill } = latest.current;
      const fill = mayFill && !touched.current;
      if (found?.grid) {
        const grid = { ...found.grid, ...withinMapLimits(found.grid) };
        const whole = grid.width === found.grid.width && grid.height === found.grid.height;
        if (fill && grid.sure && whole) {
          setNumbers(grid);
          setNote({ kind: 'filled', grid, before: numbers });
        } else {
          setNote({ kind: 'offer', grid });
        }
        return;
      }
      const height = found && squareHeight(numbers.width, found.imageWidth, found.imageHeight);
      if (fill && height && height !== numbers.height) {
        setNumbers({ ...numbers, height });
        setNote({ kind: 'squared', height, before: numbers });
      } else {
        setNote({ kind: 'none' });
      }
    };

    let cancelled = false;
    setIsDetecting(true);
    detectMapGrid(api.getAssetUrl(picture.id, 'maps'), `${picture.name} ${picture.originalName}`)
      .catch(() => null) // a picture that does not load has no grid to offer
      .then((found) => {
        if (cancelled) return;
        settle(found);
        setIsDetecting(false);
      });
    return () => {
      cancelled = true;
      setIsDetecting(false);
    };
  }, [picture]);

  return {
    isDetecting,
    /** The numbers may still change by themselves: a map made now would have the wrong ones. */
    mayStillFill: isDetecting && options.mayFill && !touched.current,
    note,
    /** The GM set a number: from here on theirs stay, and there is nothing to undo. */
    touch: () => {
      touched.current = true;
      setNote((now) => (now?.kind === 'offer' ? now : null));
    },
    apply: () => {
      if (note?.kind !== 'offer') return;
      setNote({ kind: 'filled', grid: note.grid, before: options.numbers });
      options.setNumbers(note.grid);
    },
    undo: () => {
      if (note?.kind !== 'filled' && note?.kind !== 'squared') return;
      touched.current = true;
      options.setNumbers(note.before);
      setNote(note.kind === 'filled' ? { kind: 'offer', grid: note.grid } : null);
    },
    dismiss: () => setNote(null),
  };
}

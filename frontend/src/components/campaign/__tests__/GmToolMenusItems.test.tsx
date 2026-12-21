/** The Prepare menu ends with the item library, and it opens that tool. */
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { characterMenuRows, openCharacterMenu } from '@/test/characterMenuRows';
import GmToolMenus from '../GmToolMenus';

describe('the GM Prepare menu', () => {
  it('lists the item library last and opens the items tool', () => {
    const onOpen = vi.fn();
    render(<GmToolMenus openPanels={{}} onOpen={onOpen} onOpenDocuments={() => undefined} onOpenShortcuts={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: /Prepare/ }));
    const rows = characterMenuRows();
    expect(rows[rows.length - 1]).toBe('[gem] Item library');
    fireEvent.click(openCharacterMenu()!.children[rows.length - 1]);
    expect(onOpen).toHaveBeenCalledWith('items');
  });
});

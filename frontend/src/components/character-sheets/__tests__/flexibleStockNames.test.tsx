/**
 * The server's Basic Flexible sheet keeps its section and stat names in
 * English. The sheet shows them in the app's language, and the editor stores
 * nothing for a name nobody typed over.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import type { Character } from '@/types';
import type { StatsSection } from '@/types/flexible-character-sheet';
import { FlexibleCharacterSheetView } from '../flexible/FlexibleCharacterSheetView';
import { SectionEditor } from '../flexible/components/SectionEditor';
import { StatsEditor } from '../flexible/components/sections/StatsEditor';

const stats: StatsSection = {
  id: 's1', title: 'Attributes', type: 'stats',
  fields: [
    { id: 'f1', name: 'Strength', value: 10, modifier: 0 },
    { id: 'f2', name: 'Luck', value: 12, modifier: 1 },
  ],
};

const character = {
  id: 'flex-1', userId: 'user-1', name: 'Freeform', gameSystem: null, campaignId: null, tokenImageUrl: null,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  data: {
    sections: [
      stats,
      { id: 's2', title: 'Inventory', type: 'list', items: [] },
      { id: 's3', title: 'Background', type: 'text', value: '' },
      { id: 's4', title: 'Skills', type: 'text', value: '' },
    ],
  },
} as unknown as Character;

const grip = { onPointerDown: vi.fn(), className: '' };

beforeEach(async () => {
  await act(async () => { await i18n.changeLanguage('pt-BR'); });
});
afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('en'); });
});

describe('the server\'s Basic Flexible sheet in Portuguese', () => {
  it('shows its own section and stat names translated, and any other as stored', () => {
    render(<FlexibleCharacterSheetView character={character} />);
    for (const name of ['Atributos', 'Força', 'Inventário', 'Luck']) expect(screen.getByText(name)).toBeInTheDocument();
    expect(screen.queryByText('Attributes')).not.toBeInTheDocument();
    // A text section someone called Skills is not the server's Skills.
    expect(screen.getByText('Skills')).toBeInTheDocument();
  });

  it('opens the title translated and stores only what is typed', () => {
    const onUpdate = vi.fn();
    const editor = (title: string) => (
      <SectionEditor section={{ ...stats, title }} onUpdate={onUpdate} onRemove={vi.fn()} grip={grip}>x</SectionEditor>
    );
    const { rerender } = render(editor('Attributes'));
    expect(screen.getByRole('textbox')).toHaveValue('Atributos');
    expect(onUpdate).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Attributes' } });
    expect(onUpdate).toHaveBeenCalledWith({ title: 'Attributes' });
    rerender(editor('Attributes'));
    expect(screen.getByRole('textbox')).toHaveValue('Attributes');
  });

  it('keeps the stored stat names when a value changes', () => {
    const onUpdate = vi.fn();
    render(<StatsEditor section={stats} onUpdate={onUpdate} />);
    expect(screen.getByDisplayValue('Força')).toBeInTheDocument();
    fireEvent.change(screen.getByDisplayValue('10'), { target: { value: '14' } });
    expect(onUpdate.mock.calls[0][0].fields.map((f: { name: string }) => f.name)).toEqual(['Strength', 'Luck']);
  });
});

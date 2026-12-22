/** What the server says in English about a template or a map is shown in the app's language. */
import { it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { inPortuguese } from '@/test/inPortuguese';
import type { CharacterTemplate } from '@/types';

const api = vi.hoisted(() => ({
  updateCharacterTemplate: vi.fn(), createCharacterTemplate: vi.fn(),
  getBlankSheet: vi.fn(), getCharacterTemplate: vi.fn(),
}));
vi.mock('@/services/api', () => ({ default: new Proxy(api, { get: (o, k) => (o as Record<PropertyKey, unknown>)[k] ?? vi.fn().mockResolvedValue({ data: {} }) }), api }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', platformRole: 'USER' } }) }));
vi.mock('@/hooks/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries')>()),
  useServerConfigQuery: () => ({ data: undefined }),
}));

import CharacterTemplateEditorModal from '../CharacterTemplateEditorModal';
import NewCharacterTemplateModal from '../NewCharacterTemplateModal';

const refused = (message: string) => ({ response: { status: 403, data: { message } } });
beforeEach(() => vi.clearAllMocks());

it('says in Portuguese why a template was not changed', () => inPortuguese(async () => {
  api.updateCharacterTemplate.mockRejectedValue(refused('You do not have permission to edit this template'));
  const template = { id: 't', name: 'Guerreiro', description: null, gameSystem: null, data: {}, tokenImageUrl: null, createdById: 'u1', updatedAt: '1' } as unknown as CharacterTemplate;
  render(<CharacterTemplateEditorModal template={template} onClose={vi.fn()} onSaved={vi.fn()} />);
  fireEvent.change(screen.getByDisplayValue('Guerreiro'), { target: { value: 'Guerreira' } });
  fireEvent.click(screen.getByRole('button', { name: /Salvar detalhes/ }));
  expect(await screen.findByText('Você não pode editar este modelo')).toBeInTheDocument();
}));

it('says in Portuguese why a template was not made', () => inPortuguese(async () => {
  api.createCharacterTemplate.mockRejectedValue(refused('Template data does not match the Flexible sheet layout'));
  render(<NewCharacterTemplateModal onClose={vi.fn()} onCreated={vi.fn()} />);
  fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'Guerreira' } });
  fireEvent.click(screen.getByRole('button', { name: /Publicar|Criar/ }));
  expect(await screen.findByText(i18n.t('serverText.templateLayout'))).toBeInTheDocument();
  expect(screen.queryByText(/Template data/)).toBeNull();
}));

it.each(['CreateMapModal', 'EditMapModal'])('%s shows no answer as it came', async (name) => {
  const sources = import.meta.glob('../../campaign/{CreateMapModal,EditMapModal}.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  const source = sources[`../../campaign/${name}.tsx`];
  expect(source).toContain('apiErrorMessage(err)');
  expect(source).not.toMatch(/data\?\.message/);
});

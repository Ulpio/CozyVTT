/** On a phone the page's buttons go under its title instead of off the screen. jsdom lays nothing out: the classes are what is checked. */
import { it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { inPortuguese } from '@/test/inPortuguese';
import CharacterTemplatesPage from '../CharacterTemplatesPage';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', platformRole: 'USER' } }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/services/api', () => {
  const api = { listCharacterTemplates: () => Promise.resolve({ templates: [] }) };
  return { default: api, api };
});

it('wraps the header and names its button', () => inPortuguese(() => {
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><CharacterTemplatesPage /></MemoryRouter></QueryClientProvider>);
  const label = screen.getAllByText('Novo modelo')[0];
  expect(label).not.toHaveClass('max-sm:sr-only');
  const header = screen.getByRole('heading', { level: 1 }).closest('[data-page-header]');
  expect(header).toContainElement(label);
  expect(header).toHaveClass('flex-wrap');
}));

/**
 * The way into a campaign reads in the viewer's language: the invitation, the
 * campaign's creation, the character's card and its assignment to a campaign.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { inPortuguese } from '@/test/inPortuguese';
import { CampaignStatus, GameSystem, InvitationStatus, type CampaignInvitation, type CharacterSummary } from '@/types';

vi.mock('@/services/api', () => {
  const client = {
    listCharacters: vi.fn(), acceptInvitation: vi.fn(), declineInvitation: vi.fn(),
    listCampaigns: vi.fn(), getCompendiumBooks: vi.fn(),
  };
  return { api: client, default: client };
});
const { createCampaign } = vi.hoisted(() => ({ createCampaign: vi.fn() }));
vi.mock('@/services/campaign.service', () => ({ default: { createCampaign } }));

import { api } from '@/services/api';
import InvitationModal from '../InvitationModal';
import CreateCampaignModal from '@/components/CreateCampaignModal';
import CharacterCard from '@/components/character/CharacterCard';
import AssignCharacterModal from '@/components/character/AssignCharacterModal';

const mocked = api as unknown as Record<string, ReturnType<typeof vi.fn>>;
const noop = () => undefined;

const invitation: CampaignInvitation = {
  id: 'inv-1', campaignId: 'camp-1', userId: 'u1', status: InvitationStatus.PENDING,
  createdAt: '2026-09-28T00:00:00.000Z', expiresAt: null,
  campaign: { id: 'camp-1', name: 'A Mesa', description: null, gameSystem: null, status: CampaignStatus.ACTIVE, gm: { displayName: 'Dara' } },
};

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000 - 1000).toISOString();
const character = (over: Partial<CharacterSummary> = {}) => ({
  id: 'c1', userId: 'me', name: 'Aria', gameSystem: GameSystem.FIFTH_EDITION, campaignId: null,
  tokenImageUrl: null, createdAt: daysAgo(40), updatedAt: daysAgo(40), ...over,
}) as unknown as CharacterSummary;

beforeEach(() => {
  vi.clearAllMocks();
  mocked.listCharacters.mockResolvedValue({ characters: [] });
  mocked.listCampaigns.mockResolvedValue({ campaigns: [] });
  mocked.getCompendiumBooks.mockResolvedValue([]);
});

describe('the way into a campaign, in Portuguese', () => {
  it('the invitation', async () => {
    await inPortuguese(async () => {
      render(<InvitationModal invitation={invitation} onClose={noop} onAccept={noop} onDecline={noop} onRefused={noop} />);
      expect(await screen.findByText('Nenhum personagem compatível')).toBeInTheDocument();
      expect(screen.getByRole('dialog', { name: 'Convite para campanha' })).toBeInTheDocument();
      expect(screen.getByText('Mestre:')).toBeInTheDocument();
      expect(screen.getByText('Livre')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Recusar' })).toBeInTheDocument();

      mocked.acceptInvitation.mockRejectedValue(new Error(''));
      fireEvent.click(screen.getByRole('button', { name: 'Aceitar convite' }));
      expect(await screen.findByText('Não foi possível aceitar o convite.')).toBeInTheDocument();
    });
  });

  it('the creation of a campaign', async () => {
    await inPortuguese(async () => {
      render(<CreateCampaignModal isOpen onClose={noop} onSuccess={noop} />);
      expect(screen.getByRole('dialog', { name: 'Criar campanha' })).toBeInTheDocument();
      expect(screen.getByLabelText(/Sistema de jogo/)).toBeInTheDocument();
      createCampaign.mockRejectedValue(new Error(''));
      fireEvent.change(screen.getByLabelText(/Nome da campanha/), { target: { value: 'Mesa' } });
      fireEvent.click(screen.getByRole('button', { name: 'Criar campanha' }));
      expect(await screen.findByText('Não foi possível criar a campanha.')).toBeInTheDocument();
      expect(screen.queryByText(/required/)).not.toBeInTheDocument();
    });
  });

  it("the character's card and its menu", async () => {
    await inPortuguese(() => {
      render(
        <CharacterCard character={character()} campaign={null} onView={noop} onEdit={noop}
          onCopy={noop} onDelete={noop} onAssign={noop} onExport={noop} />
      );
      expect(screen.getByText('Em nenhuma campanha')).toBeInTheDocument();
      expect(screen.getByText('Há 1 mês')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Ações do personagem' }));
      for (const name of ['Editar personagem', 'Duplicar', 'Levar para uma campanha', 'Exportar como JSON', 'Excluir personagem']) {
        expect(screen.getByRole('button', { name })).toBeInTheDocument();
      }
    });
  });

  it('the assignment of a character', async () => {
    await inPortuguese(async () => {
      render(<AssignCharacterModal isOpen character={character()} onClose={noop} onConfirm={async () => {}} />);
      expect(await screen.findByText(/Nenhuma campanha compatível/)).toBeInTheDocument();
      expect(screen.getByRole('dialog', { name: 'Levar para uma campanha' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Cancelar' })).toBeInTheDocument();
    });
  });
});

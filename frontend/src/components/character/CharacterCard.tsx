// ============================================
// Character Card Component
// Displays character info with glassmorphism style
// ============================================

import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CharacterSummary, Campaign } from '@/types';
import { User, Calendar, Link2, MoreVertical, Edit, Copy, Trash2, FileDown, Link as LinkIcon } from 'lucide-react';
import GameSystemBadge from '@/components/common/GameSystemBadge';
import { motion, AnimatePresence } from 'framer-motion';
import { useMotionExit } from '@/utils/motion';
import { agoText } from '@/utils/agoText';

interface CharacterCardProps {
  character: CharacterSummary;
  campaign?: Campaign | null;
  /** Clicking the card body — opens the sheet to read. */
  onView: (character: CharacterSummary) => void;
  onEdit: (character: CharacterSummary) => void;
  /** False hides Edit, for an owner who is a spectator in the character's campaign. */
  canEdit?: boolean;
  onCopy: (character: CharacterSummary) => void;
  onDelete: (character: CharacterSummary) => void;
  onAssign: (character: CharacterSummary) => void;
  onExport: (character: CharacterSummary) => void;
}

function CharacterCardInner({
  character,
  campaign,
  onView,
  onEdit,
  canEdit = true,
  onCopy,
  onDelete,
  onAssign,
  onExport,
}: CharacterCardProps) {
  const { t } = useTranslation();
  const [showMenu, setShowMenu] = useState(false);
  const menuExit = useMotionExit({ opacity: 0, scale: 0.95, y: -10 });

  // Handle card click — opens the sheet to read, not to edit. Editing is a
  // deliberate step from the Edit button on the sheet or in this card's menu.
  const handleCardClick = () => {
    onView(character);
  };

  // Handle menu item click (prevent card click propagation)
  const handleMenuItemClick = (e: React.MouseEvent, action: () => void) => {
    e.stopPropagation();
    setShowMenu(false);
    action();
  };

  // Toggle menu (prevent card click)
  const handleMenuToggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    setShowMenu(!showMenu);
  };

  // Close menu when clicking outside
  const handleClickOutside = () => {
    if (showMenu) {
      setShowMenu(false);
    }
  };

  return (
    <>
      {/* Backdrop to close menu */}
      {showMenu && (
        <div
          className="fixed inset-0 z-10"
          onClick={handleClickOutside}
        />
      )}

      <div
        onClick={handleCardClick}
        className={`group relative glass-panel p-6 text-left transition-all duration-300
                   hover:scale-105 hover:shadow-xl hover:shadow-moss-green/20
                   focus:outline-hidden focus:ring-2 focus:ring-moss-green/50 focus:scale-105
                   active:scale-100 w-full cursor-pointer ${showMenu ? 'z-50' : 'z-0'}`}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleCardClick();
          }
        }}
        style={{
          transformStyle: 'preserve-3d',
        }}
      >
        {/* Actions Menu Button (Top Right) */}
        <div className="absolute top-4 right-4 z-20">
          <button
            onClick={handleMenuToggle}
            className="p-2 rounded-lg hover:bg-warm-gray/20 transition-colors
                     focus:outline-hidden focus:ring-2 focus:ring-moss-green/50"
            aria-label={t('characterCard.actions')}
            type="button"
          >
            <MoreVertical className="w-5 h-5 text-stone-gray" />
          </button>

          {/* Dropdown Menu */}
          <AnimatePresence>
            {showMenu && (
              <motion.div
                initial={{ opacity: 0, scale: 0.95, y: -10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={menuExit}
                transition={{ duration: 0.15 }}
                className="absolute right-0 mt-2 w-48 rounded-lg shadow-xl z-50
                           bg-surface-light/95 backdrop-blur-cozy border border-brand/20"
              >
                <div className="py-1">
                  {canEdit && (
                    <button
                      onClick={(e) => handleMenuItemClick(e, () => onEdit(character))}
                      className="w-full px-4 py-2 text-left text-sm text-stone-gray hover:bg-moss-green/10
                               flex items-center gap-2 transition-colors"
                    >
                      <Edit className="w-4 h-4" />
                      {t('characterCard.edit')}
                    </button>
                  )}

                  <button
                    onClick={(e) => handleMenuItemClick(e, () => onCopy(character))}
                    className="w-full px-4 py-2 text-left text-sm text-stone-gray hover:bg-moss-green/10
                             flex items-center gap-2 transition-colors"
                  >
                    <Copy className="w-4 h-4" />
                    {t('characterCard.copy')}
                  </button>

                  <button
                    onClick={(e) => handleMenuItemClick(e, () => onAssign(character))}
                    className="w-full px-4 py-2 text-left text-sm text-stone-gray hover:bg-moss-green/10
                             flex items-center gap-2 transition-colors"
                  >
                    <LinkIcon className="w-4 h-4" />
                    {t(campaign ? 'characterCard.reassign' : 'characterCard.assign')}
                  </button>

                  <button
                    onClick={(e) => handleMenuItemClick(e, () => onExport(character))}
                    className="w-full px-4 py-2 text-left text-sm text-stone-gray hover:bg-moss-green/10
                             flex items-center gap-2 transition-colors"
                  >
                    <FileDown className="w-4 h-4" />
                    {t('characterCard.export')}
                  </button>

                  <div className="border-t border-moss-green/20 my-1" />

                  <button
                    onClick={(e) => handleMenuItemClick(e, () => onDelete(character))}
                    className="w-full px-4 py-2 text-left text-sm text-danger-ink hover:bg-spirit-red/10
                             flex items-center gap-2 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                    {t('characterCard.delete')}
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Character Avatar/Token */}
        <div className="mb-4 flex items-center gap-4">
          <div className="w-16 h-16 rounded-lg bg-moss-green/10 border-2 border-moss-green/30
                        flex items-center justify-center overflow-hidden">
            {character.tokenImageUrl ? (
              <img
                src={character.tokenImageUrl}
                alt={character.name}
                loading="lazy"
                className="w-full h-full object-cover"
              />
            ) : (
              <User className="w-8 h-8 text-brand-ink" />
            )}
          </div>

          <div className="flex-1 min-w-0 pr-8">
            {/* Character Name */}
            <h3 className="text-xl font-semibold text-brand-ink mb-1 truncate
                         group-hover:text-spirit-ink transition-colors">
              {character.name}
            </h3>

            {/* Game System Badge */}
            <GameSystemBadge gameSystem={character.gameSystem} size="md" />
          </div>
        </div>

        {/* Campaign Assignment Status */}
        {campaign && (
          <div className="mb-4 px-3 py-2 rounded-lg bg-spirit-purple/10 border border-spirit-purple/30">
            <div className="flex items-center gap-2">
              <Link2 className="w-4 h-4 text-spirit-ink" />
              <span className="text-sm font-medium text-spirit-ink">
                {t('characterCard.assignedTo')}
              </span>
              <span className="text-sm text-stone-gray truncate">
                {campaign.name}
              </span>
            </div>
          </div>
        )}

        {!campaign && (
          <div className="mb-4 px-3 py-2 rounded-lg bg-warm-gray/10 border border-warm-gray/30">
            <div className="flex items-center gap-2">
              <Link2 className="w-4 h-4 text-warm-gray" />
              <span className="text-sm text-warm-gray">
                {t('characterCard.unassigned')}
              </span>
            </div>
          </div>
        )}

        {/* Info Grid */}
        <div className="space-y-2 text-sm">
          {/* Last Updated */}
          <div className="flex items-center gap-2 text-stone-gray">
            <Calendar className="w-4 h-4 text-accent-ink" />
            <span className="text-warm-gray">{t('characterCard.updated')}</span>
            <span className="text-stone-gray font-medium">{agoText(character.updatedAt, t)}</span>
          </div>
        </div>

        {/* Hover Overlay Effect */}
        <div className="absolute inset-0 rounded-lg bg-linear-to-br/srgb from-moss-green/5 to-spirit-purple/5
                        opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none"
             style={{ transform: 'translateZ(-1px)' }} />
      </div>
    </>
  );
}

// Memoised so the character grid only re-renders a card when its own props change
// (e.g. the character was edited or the menu toggled), not on every sibling update.
const CharacterCard = memo(CharacterCardInner);
export default CharacterCard;

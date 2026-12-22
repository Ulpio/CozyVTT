/**
 * Table Display Component
 */

import { useTranslation } from 'react-i18next';
import React from 'react';
import type { TableSection } from '../../../../../types/flexible-character-sheet';

interface TableDisplayProps {
  section: TableSection;
}

export const TableDisplay: React.FC<TableDisplayProps> = ({ section }) => {
  const { t } = useTranslation();
  if (section.rows.length === 0) {
    return (
      <div className="p-4 text-center text-stone-gray">
        {t('flexSheet.emptyTable')}
      </div>
    );
  }

  return (
    <div className="p-4 overflow-x-auto">
      <table className="w-full border-collapse">
        <thead>
          <tr className="bg-moss-green/10 border-b-2 border-moss-green/30">
            {section.columns.map((column) => (
              <th
                key={column.id}
                className="px-4 py-2 text-left text-sm font-semibold text-brand-ink"
                style={{ width: column.width }}
              >
                {column.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {section.rows.map((row, rowIndex) => (
            <tr
              key={row.id}
              className={`border-b border-stone-gray/20 hover:bg-ink/10 transition-colors ${
                rowIndex % 2 === 0 ? 'bg-ink/5' : ''
              }`}
            >
              {section.columns.map((column) => (
                <td key={column.id} className="px-4 py-2 text-warm-gray">
                  {row.cells[column.id] || ''}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

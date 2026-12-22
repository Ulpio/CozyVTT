/**
 * What the server tells an administrator, in Portuguese: a failed restore says
 * exactly what was changed and what was not, and the activity log's stored
 * English lines are shown translated.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { serverText } from '../serverText';

beforeAll(async () => { await i18n.changeLanguage('pt-BR'); });
afterAll(async () => { await i18n.changeLanguage('en'); });

const SAVED = 'The database as it was before is saved as backup-1.zip in the backup list.';
const SAVED_PT = 'O banco de dados como estava antes foi salvo como backup-1.zip na lista de backups.';

describe('a restore that failed', () => {
  it('says the database is unchanged when it is', () => {
    expect(serverText(`Database restore failed and the existing database is unchanged. Check server logs for details. ${SAVED}`))
      .toBe(`A restauração do banco de dados falhou, e o banco atual continua como estava. Veja os detalhes nos logs do servidor. ${SAVED_PT}`);
  });

  it('translates the reason a file was refused, and that nothing was changed', () => {
    expect(serverText("This file cannot be restored because it stops partway through a table's rows, so it was cut short. Nothing was changed."))
      .toBe('Este arquivo não pode ser restaurado porque para no meio das linhas de uma tabela, então foi cortado. Nada foi alterado.');
    expect(serverText('The archive is damaged: uploads/a.png cannot be read. Nothing was changed.'))
      .toBe('O arquivo está danificado: não foi possível ler uploads/a.png. Nada foi alterado.');
  });

  it('says that the files failed too only when they did', () => {
    const start = 'The backup was restored, but bringing its database up to this version failed. Restart the backend (docker compose restart backend), which runs migrations on start, then check the server logs. ';
    const files = "Copying the uploaded files failed too (ENOSPC); once the backend is up, restore again or copy the archive's uploads folder in by hand. ";
    expect(serverText(start + SAVED)).not.toContain('arquivos enviados');
    expect(serverText(start + files + SAVED)).toContain('A cópia dos arquivos enviados também falhou (ENOSPC)');
    expect(serverText(start + files + SAVED)).toContain(SAVED_PT);
  });
});

describe('a line of the activity log', () => {
  it('lists an account\'s changes one by one', () => {
    expect(serverText('Changed the account of sam@example.com: Global Assets granted; display name changed from "Sam" to "Samuel"'))
      .toBe('Mudou a conta de sam@example.com: passou a cuidar dos arquivos globais; nome de exibição mudado de "Sam" para "Samuel"');
  });

  it('names a role as the rest of the panel does', () => {
    expect(serverText('Created user kit@example.com with role USER')).toBe('Criou o usuário kit@example.com com a função Usuário');
  });

  it('is shown as stored when it is not one the app knows', () => {
    expect(serverText('Something an older version wrote')).toBe('Something an older version wrote');
  });
});

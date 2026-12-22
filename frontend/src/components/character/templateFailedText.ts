/** What is said when a character was made and its template was not published, with the server's reason when it gave one. */

import type { TFunction } from 'i18next';
import type { TemplatePublishFailure } from './NewCharacterModal';

export function templateFailedText(t: TFunction, name: string, failure: TemplatePublishFailure): string {
  const reason = failure.reason?.trim();
  let because = '.';
  if (reason) because = /[.!?]$/.test(reason) ? `: ${reason}` : `: ${reason}.`;
  return t('charactersPage.templateFailed', { name, because });
}

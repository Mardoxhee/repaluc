'use client';

import { clearFormDraft, getScopedDraftKey, readFormDraft, saveFormDraft } from './pecmuFormDraftStorage';

export type ConsentDraft = {
  values: Record<string, unknown>;
  file: File | null;
  createdConsentId?: number | null;
};

export function getConsentDraftKey(ficheId: number, consentId?: number) {
  return getScopedDraftKey('consent', ficheId, String(consentId ?? 'new'));
}

export async function readConsentDraft(key: string): Promise<ConsentDraft | null> {
  const draft = await readFormDraft(key);
  if (!draft) return null;
  const { files, ...metadata } = draft;
  const file = files.file;
  return { ...metadata, file: file && !Array.isArray(file) ? file : null };
}

export function saveConsentDraft(key: string, update: Partial<ConsentDraft>) {
  const { file, ...metadata } = update;
  return saveFormDraft(key, { ...metadata, files: file === undefined ? undefined : { file } });
}

export const clearConsentDraft = clearFormDraft;

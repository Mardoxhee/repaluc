'use client';

import { getConnectedConsentAgent } from './currentUser';
import type { CaptureKind } from './phoneCapture';
import { savePendingVictimDoc } from './victimDocsCache';
import { savePendingVictimPhoto } from './victimPhotosCache';

export function readImageDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Impossible de lire la photo.'));
    reader.onabort = () => reject(new Error('Lecture de la photo interrompue.'));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}

export async function saveReceivedPhoneCapture(
  victimId: number, kind: CaptureKind, file: File, transferId: string,
): Promise<void> {
  if (!Number.isSafeInteger(victimId) || victimId <= 0 || !transferId) {
    throw new Error('La capture ne correspond à aucun dossier ouvert.');
  }
  const capturedBy = getConnectedConsentAgent()?.nomAgentFonarev;
  if (kind === 'identity') {
    await savePendingVictimDoc({
      victimId, file, label: "Pièce d'identité", category: 'document', transferId, capturedBy,
    });
    return;
  }
  await savePendingVictimPhoto(victimId, await readImageDataUrl(file), { transferId, capturedBy });
}

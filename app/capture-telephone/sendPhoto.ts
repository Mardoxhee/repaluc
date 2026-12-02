import { readCaptureStatus, uploadPhoneCapture, type CaptureStatus } from '../utils/phoneCapture';
import { DEFAULT_PHOTO_WIRE_BYTES } from './preparePhoto';

// If a response is lost, the PC may already have the file. Change ciphertext
// only after an explicit size rejection and while the relay is still empty.
export async function sendPhotoWithSizeRecovery(
  id: string, token: string, encrypted: Blob,
  onProgress: (loaded: number, total: number) => void,
  prepareSmaller: (maxWireBytes: number) => Promise<Blob>,
): Promise<'accepted' | CaptureStatus> {
  let body = encrypted;
  for (let reductions = 0; ; reductions++) {
    try {
      await uploadPhoneCapture(id, token, body, onProgress);
      return 'accepted';
    } catch (error) {
      if ((error as { status?: number })?.status !== 413) throw error;
      const status = await readCaptureStatus(id, token);
      if (status.state !== 'waiting') return status;
      const limit = Math.min(DEFAULT_PHOTO_WIRE_BYTES, Math.floor(body.size / 2));
      if (reductions < 4 && limit > 28) {
        const smaller = await prepareSmaller(limit);
        if (smaller.size <= limit && smaller.size > 28) {
          body = smaller;
          continue;
        }
      }
      throw Object.assign(new Error('Le serveur refuse encore la photo de ' + Math.ceil(body.size / 1024) + ' Kio (HTTP 413).'), { status: 413 });
    }
  }
}

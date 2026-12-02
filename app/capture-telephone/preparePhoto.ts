import { MAX_CAPTURE_BYTES } from '../utils/phoneCapture';
import { withDeviceDeadline } from './deviceDeadline';

export const DEFAULT_PHOTO_WIRE_BYTES = 950 * 1024;
// encryptCapture adds a 12-byte IV and a 16-byte authentication tag to the JPEG.
const ENVELOPE_OVERHEAD = 28;

function encodeJpeg(canvas: HTMLCanvasElement, quality: number) {
  return withDeviceDeadline(
    new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality)),
    25_000, 'La conversion de la photo en JPEG a pris trop de temps. Réessayez.',
  );
}

export async function preparePhoto(file: Blob, maxWireBytes = DEFAULT_PHOTO_WIRE_BYTES): Promise<Blob> {
  if (!Number.isSafeInteger(maxWireBytes) || maxWireBytes <= ENVELOPE_OVERHEAD) {
    throw new Error('La taille autorisée ne permet pas de transmettre une photo.');
  }
  const maxJpegBytes = Math.min(MAX_CAPTURE_BYTES, maxWireBytes - ENVELOPE_OVERHEAD);
  if (file.size > 50 * 1024 * 1024) {
    throw new Error('Cette photo est trop volumineuse. Choisissez une image plus petite.');
  }
  const url = URL.createObjectURL(file);
  const image = new Image();
  const canvas = document.createElement('canvas');
  try {
    const loaded = new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('Ce téléphone ne peut pas lire cette image. Choisissez une photo JPEG dans la galerie.'));
      image.src = url;
    });
    await withDeviceDeadline(loaded, 25_000, 'Le téléphone n’a pas terminé la lecture de la photo. Réessayez ou choisissez une image plus petite.');
    // Re-encoding preserves visual orientation and removes camera location metadata.
    const originalEdge = Math.max(image.naturalWidth, image.naturalHeight);
    if (!originalEdge) throw new Error('Ce téléphone ne peut pas lire les dimensions de cette photo.');
    let longEdge = Math.min(2560, originalEdge);
    const minimumEdge = Math.min(1024, longEdge);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Impossible de préparer la photo sur cet appareil.');
    for (;;) {
      const scale = longEdge / originalEdge;
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.fillStyle = 'white';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);

      // Keep fine print at the current resolution when a quality adjustment is enough.
      let jpegBytes = 0;
      for (const quality of [0.88, 0.78, 0.70]) {
        const photo = await encodeJpeg(canvas, quality);
        if (!photo?.size || photo.type !== 'image/jpeg') throw new Error('Impossible de préparer une photo JPEG sur cet appareil.');
        if (photo.size <= maxJpegBytes) return photo;
        jpegBytes = photo.size;
      }
      if (longEdge === minimumEdge) break;
      // Estimate new dimensions from the measured JPEG size and always resample from the source.
      const ratio = Math.min(0.80, Math.sqrt(maxJpegBytes / jpegBytes));
      longEdge = Math.max(minimumEdge, Math.floor(longEdge * ratio));
    }
    throw new Error('La limite du serveur est trop basse pour garder les détails de cette photo lisibles.');
  } finally {
    image.onload = image.onerror = null;
    image.removeAttribute('src');
    canvas.width = canvas.height = 0;
    URL.revokeObjectURL(url);
  }
}

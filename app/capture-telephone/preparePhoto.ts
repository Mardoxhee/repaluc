import { MAX_CAPTURE_BYTES } from '@/app/utils/phoneCapture';
import { withDeviceDeadline } from './deviceDeadline';

export async function preparePhoto(file: File): Promise<Blob> {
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
    const scale = Math.min(1, 2560 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Impossible de préparer la photo sur cet appareil.');
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const photo = await withDeviceDeadline(
      new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.88)),
      25_000, 'La conversion de la photo en JPEG a pris trop de temps. Réessayez ou choisissez une image plus petite.',
    );
    if (!photo?.size || photo.size > MAX_CAPTURE_BYTES) {
      throw new Error('Impossible de préparer cette photo. Essayez avec une image plus petite.');
    }
    return photo;
  } finally {
    image.onload = image.onerror = null;
    image.removeAttribute('src');
    canvas.width = canvas.height = 0;
    URL.revokeObjectURL(url);
  }
}

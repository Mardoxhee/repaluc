import { MAX_CAPTURE_BYTES } from '@/app/utils/phoneCapture';

export async function preparePhoto(file: File): Promise<Blob> {
  if (file.size > 50 * 1024 * 1024) {
    throw new Error('Cette photo est trop volumineuse. Choisissez une image plus petite.');
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      throw new Error('Ce format d’image est illisible sur ce téléphone. Prenez une autre photo ou choisissez une image JPEG.');
    }
    // The browser applies camera orientation. Re-encoding also removes location metadata.
    const scale = Math.min(1, 2560 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Impossible de préparer la photo sur cet appareil.');
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const photo = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    if (!photo || photo.size > MAX_CAPTURE_BYTES) {
      throw new Error('Impossible de préparer cette photo. Essayez avec une image plus petite.');
    }
    return photo;
  } finally {
    URL.revokeObjectURL(url);
  }
}

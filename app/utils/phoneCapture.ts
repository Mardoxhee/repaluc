export const MAX_CAPTURE_BYTES = 8 * 1024 * 1024;
export type CaptureKind = 'portrait' | 'identity';
export type CaptureStatus = {
  kind: CaptureKind;
  state: 'waiting' | 'uploaded' | 'received';
  expiresAt: number;
};

export const captureEndpoint = (id: string) => '/api/capture-telephone/' + encodeURIComponent(id);

export async function captureRequest(url: string, token: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers);
  headers.set('Authorization', 'Bearer ' + token);
  const response = await fetch(url, { ...options, headers, credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer' });
  if (response.ok) return response;
  const detail = await response.json().catch(() => null);
  const message = typeof detail?.message === 'string' ? detail.message : 'Le transfert a échoué (HTTP ' + response.status + ').';
  throw Object.assign(new Error(message), { status: response.status });
}

export async function readCaptureStatus(id: string, token: string, signal?: AbortSignal): Promise<CaptureStatus> {
  const response = await captureRequest(captureEndpoint(id), token, { signal });
  return response.json();
}

export function newCaptureKey(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function importCaptureKey(key: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(key)) throw new Error('Ce lien de capture est incomplet.');
  const bytes = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), ch => ch.charCodeAt(0));
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encryptCapture(file: Blob, key: string): Promise<Blob> {
  if (!file.size || file.size > MAX_CAPTURE_BYTES) throw new Error('La photo doit peser au maximum 8 Mo.');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await importCaptureKey(key), await file.arrayBuffer());
  return new Blob([iv, encrypted], { type: 'application/octet-stream' });
}

export async function decryptCapture(envelope: Blob, key: string): Promise<Blob> {
  if (envelope.size <= 28 || envelope.size > MAX_CAPTURE_BYTES + 28) throw new Error('La taille de la photo reçue est incorrecte.');
  const bytes = await envelope.arrayBuffer();
  const content = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(bytes, 0, 12) }, await importCaptureKey(key), bytes.slice(12));
  const header = new Uint8Array(content, 0, Math.min(12, content.byteLength));
  const startsWith = (signature: number[]) => signature.every((byte, index) => header[index] === byte);
  let type: string;
  if (startsWith([0xff, 0xd8, 0xff])) type = 'image/jpeg';
  else if (startsWith([137, 80, 78, 71, 13, 10, 26, 10])) type = 'image/png';
  else if (String.fromCharCode(...header.slice(0, 4)) === 'RIFF' && String.fromCharCode(...header.slice(8, 12)) === 'WEBP') type = 'image/webp';
  else throw new Error('Le fichier reçu doit être une photo JPEG, PNG ou WebP.');
  return new Blob([content], { type });
}

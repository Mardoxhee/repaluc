export const MAX_CAPTURE_BYTES = 8 * 1024 * 1024;
export type CaptureKind = 'portrait' | 'identity';
export type CaptureStatus = {
  kind: CaptureKind;
  state: 'waiting' | 'uploaded' | 'received';
  phoneConnected?: boolean;
  receivedDigest?: string;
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
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal?.aborted) cancel();
  else signal?.addEventListener('abort', cancel, { once: true });
  const timeout = setTimeout(cancel, 15_000);
  try {
    const response = await captureRequest(captureEndpoint(id), token, { signal: controller.signal });
    return await response.json();
  } catch (error) {
    if (controller.signal.aborted && !signal?.aborted) throw new Error('Le relais de capture ne répond pas.');
    throw error;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', cancel);
  }
}

export function uploadPhoneCapture(
  id: string, token: string, encrypted: Blob, onProgress: (loaded: number, total: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    let timeout: ReturnType<typeof setTimeout>;
    let loaded = 0;
    const restartTimeout = () => {
      clearTimeout(timeout);
      timeout = setTimeout(() => {
        reject(new Error(loaded >= encrypted.size
          ? 'Le relais n’a pas confirmé la réception. Vous pouvez réessayer avec la même photo.'
          : 'L’envoi est interrompu depuis une minute. Vérifiez la connexion puis réessayez.'));
        request.abort();
      }, 60_000);
    };
    const progress = (bytes: number) => {
      if (bytes <= loaded) return;
      loaded = Math.min(bytes, encrypted.size);
      onProgress(loaded, encrypted.size);
      restartTimeout();
    };
    request.upload.onprogress = event => progress(event.loaded);
    request.upload.onload = () => progress(encrypted.size);
    request.onload = () => {
      clearTimeout(timeout);
      const result = request.response;
      if (request.status >= 200 && request.status < 300) {
        if (result?.state === 'uploaded' || result?.state === 'received') resolve();
        else reject(new Error('Le relais a renvoyé une réponse inattendue. La photo peut être renvoyée.'));
        return;
      }
      const detail = typeof result?.message === 'string' ? result.message : 'Le transfert a échoué.';
      const reason = request.status === 413 ? 'Cette photo dépasse la taille acceptée par le serveur (HTTP 413).'
        : detail + ' (HTTP ' + request.status + ')';
      reject(Object.assign(new Error(reason), { status: request.status }));
    };
    request.onerror = request.onabort = () => {
      clearTimeout(timeout);
      reject(new Error('Connexion au relais interrompue. La photo peut être renvoyée.'));
    };
    request.open('PUT', captureEndpoint(id));
    request.setRequestHeader('Authorization', 'Bearer ' + token);
    request.setRequestHeader('Content-Type', 'application/octet-stream');
    request.responseType = 'json';
    onProgress(0, encrypted.size);
    request.send(encrypted);
    restartTimeout();
  });
}

export function newCaptureKey(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// The desktop acknowledgment contains the SHA-256 digest of the encrypted file.
export async function matchesReceivedPhoto(encrypted: Blob, expectedDigest: string): Promise<boolean> {
  const bytes = await crypto.subtle.digest('SHA-256', await encrypted.arrayBuffer());
  const hex = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
  return hex === expectedDigest;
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

import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { link, lstat, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ttl = 15 * 60_000;
const maxFileBytes = 8 * 1024 * 1024 + 28;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
type Kind = 'portrait' | 'identity';
type Metadata = { kind: Kind; expiresAt: number; desktop: string; phone: string };

class RelayError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function missing(error: unknown, code: string) {
  return (error as NodeJS.ErrnoException)?.code === code;
}

function digest(value: string | Buffer) {
  return createHash('sha256').update(value).digest('hex');
}

function bearer(request: Request) {
  const token = /^Bearer ([^\s,]+)$/i.exec(request.headers.get('authorization') || '')?.[1];
  if (!token) throw new RelayError(401, 'Authentification requise.');
  return token;
}

function assertActive(expiresAt: number) {
  if (Date.now() >= expiresAt) throw new RelayError(410, 'Ce QR code a expiré.');
}

function rootDir() {
  return process.env.CAPTURE_RELAY_DIR || join(tmpdir(), 'repaluc-captures-v1');
}

let cleanupTimer: NodeJS.Timeout | undefined;

async function clean(dir: string) {
  const entries = await readdir(dir, { withFileTypes: true });
  const now = Date.now();
  const window = Math.floor(now / ttl);
  await Promise.all(entries.map(async entry => {
    const path = join(dir, entry.name);
    if (entry.isFile() && /^quota-\d+-/.test(entry.name)) {
      if (Number(entry.name.split('-')[1]) < window) await rm(path, { force: true });
    } else if (entry.isDirectory() && uuid.test(entry.name)) {
      try {
        // The metadata timestamp survives subsequent uploads and acknowledgements.
        let started: number;
        try { started = (await stat(join(path, 'meta'))).mtimeMs; }
        catch (error) {
          if (!missing(error, 'ENOENT')) throw error;
          started = (await stat(path)).mtimeMs;
        }
        if (started + ttl <= now) await rm(path, { recursive: true, force: true });
      } catch (error) { if (!missing(error, 'ENOENT')) throw error; }
    }
  }));
}

async function storage() {
  const dir = rootDir();
  await mkdir(dir, { mode: 0o700, recursive: true });
  const info = await lstat(dir);
  if (!info.isDirectory() || (info.mode & 0o077) !== 0 || (process.getuid && info.uid !== process.getuid())) {
    throw new RelayError(503, 'Le stockage privé des captures est indisponible.');
  }
  if (!cleanupTimer) {
    cleanupTimer = setInterval(() => { void clean(rootDir()).catch(() => {}); }, 60_000);
    cleanupTimer.unref();
  }
  return dir;
}

// Exclusive files give each time window a fixed admission budget across workers.
async function reserve(dir: string, group: string, limit: number, window: number) {
  for (let slot = 0; slot < limit; slot++) {
    const path = join(dir, `quota-${window}-${group}-${slot}`);
    try {
      await writeFile(path, '', { flag: 'wx', mode: 0o600 });
      return path;
    } catch (error) { if (!missing(error, 'EEXIST')) throw error; }
  }
  throw new RelayError(429, 'Trop de captures demandées. Réessayez plus tard.');
}

async function bytes(request: Request, limit: number, uploadExpiresAt?: number) {
  if (Number(request.headers.get('content-length')) > limit) throw new RelayError(413, 'Fichier trop volumineux.');
  if (!request.body) throw new RelayError(400, 'Données manquantes.');
  const reader = request.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  let timeoutError: RelayError | undefined;
  function armTimeout() {
    const timeoutMs = uploadExpiresAt === undefined ? 60_000 : Math.min(60_000, uploadExpiresAt - Date.now());
    return setTimeout(() => {
      timeoutError = uploadExpiresAt !== undefined && Date.now() >= uploadExpiresAt
        ? new RelayError(410, 'Ce QR code a expiré pendant le transfert.')
        : new RelayError(408, 'Le relais ne reçoit plus de données. Vérifiez la connexion puis réessayez.');
      void reader.cancel().catch(() => {});
    }, Math.max(0, timeoutMs));
  }
  let timeout = armTimeout();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (timeoutError) throw timeoutError;
      if (done) break;
      if (!value.byteLength) continue;
      size += value.byteLength;
      if (size > limit) {
        void reader.cancel().catch(() => {});
        throw new RelayError(413, 'Fichier trop volumineux.');
      }
      chunks.push(Buffer.from(value));
      if (uploadExpiresAt !== undefined) {
        clearTimeout(timeout);
        timeout = armTimeout();
      }
    }
  } finally {
    clearTimeout(timeout);
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

async function checkVictim(token: string, id: number) {
  const base = process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/+$/, '');
  if (!base) throw new RelayError(503, 'L’adresse de l’API de vérification des dossiers est indisponible.');
  let response: Response;
  try {
    response = await fetch(`${base}/victime/${id}`, {
      headers: { Authorization: `Bearer ${token}` }, cache: 'no-store',
      redirect: 'error', signal: AbortSignal.timeout(10_000),
    });
  } catch { throw new RelayError(503, 'Impossible de vérifier l’accès au dossier.'); }
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    if ([401, 403, 404].includes(response.status)) throw new RelayError(response.status, 'Accès au dossier refusé ou dossier introuvable.');
    throw new RelayError(503, 'Impossible de vérifier l’accès au dossier.');
  }
  const result = await response.json().catch(() => null);
  const returnedId = (result?.data ?? result)?.id;
  if (returnedId !== id && returnedId !== String(id)) throw new RelayError(403, 'Le dossier demandé n’a pas pu être vérifié.');
}

export async function createCapture(request: Request) {
  const token = bearer(request);
  let body;
  const json = await bytes(request, 1024);
  try { body = JSON.parse(json.toString('utf8')); }
  catch { throw new RelayError(400, 'Demande de capture invalide.'); }
  if (!Number.isSafeInteger(body?.victimId) || body.victimId < 1 || !['portrait', 'identity'].includes(body.kind)) {
    throw new RelayError(400, 'Dossier ou type de capture invalide.');
  }
  await checkVictim(token, body.victimId);

  const dir = await storage();
  await clean(dir);
  const window = Math.floor(Date.now() / ttl);
  const globalSlot = await reserve(dir, 'all', 64, window);
  try { await reserve(dir, digest(token), 12, window); }
  catch (error) { await rm(globalSlot, { force: true }); throw error; }

  const id = randomUUID();
  const desktopToken = randomBytes(32).toString('base64url');
  const phoneToken = randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + ttl;
  const meta: Metadata = { kind: body.kind, expiresAt, desktop: digest(desktopToken), phone: digest(phoneToken) };
  const path = join(dir, id);
  await mkdir(path, { mode: 0o700 });
  await writeFile(join(path, 'meta'), JSON.stringify(meta), { mode: 0o600, flag: 'wx' });
  return Response.json({ id, desktopToken, phoneToken, expiresAt }, { status: 201, headers });
}

// A hard link publishes complete bytes once, even if two workers handle a retry.
async function publish(dir: string, name: string, data: Buffer | string) {
  const tmp = join(dir, randomUUID());
  try {
    await writeFile(tmp, data, { flag: 'wx', mode: 0o600 });
    try { await link(tmp, join(dir, name)); return true; }
    catch (error) { if (!missing(error, 'EEXIST')) throw error; return false; }
  } finally { await rm(tmp, { force: true }); }
}

async function optionalFile(path: string) {
  try { return await readFile(path); }
  catch (error) { if (!missing(error, 'ENOENT')) throw error; return null; }
}

async function receipt(dir: string) {
  return (await optionalFile(join(dir, 'terminal')))?.toString('ascii');
}

function photoState(terminal: string | undefined, uploaded: boolean) {
  if (terminal === 'cancel') throw new RelayError(410, 'Cette capture a été annulée.');
  if (terminal) return 'received';
  return uploaded ? 'uploaded' : 'waiting';
}

function requireSame(expected: string, actual: string) {
  if (expected !== actual) throw new RelayError(409, 'Une autre photo a déjà été envoyée.');
}

let uploads = 0;

export async function accessCapture(request: Request, id: string) {
  const token = bearer(request);
  if (!uuid.test(id)) throw new RelayError(404, 'Capture introuvable.');
  const dir = join(await storage(), id);
  const raw = await optionalFile(join(dir, 'meta'));
  if (!raw) throw new RelayError(410, 'Ce QR code a expiré ou est indisponible.');
  const meta: Metadata = JSON.parse(raw.toString());
  const tokenHash = Buffer.from(digest(token), 'hex');
  const desktop = timingSafeEqual(tokenHash, Buffer.from(meta.desktop, 'hex'));
  const phone = timingSafeEqual(tokenHash, Buffer.from(meta.phone, 'hex'));
  const file = request.method === 'GET' && new URL(request.url).searchParams.get('file') === '1';
  if ((!desktop && !phone) || (request.method === 'PUT' && !phone) ||
      ((file || request.method === 'PATCH' || request.method === 'DELETE') && !desktop)) {
    throw new RelayError(403, 'Accès à cette capture refusé.');
  }
  assertActive(meta.expiresAt);
  const blob = join(dir, 'photo');
  const connected = join(dir, 'phone-connected');
  const phoneStatusRequest = phone && request.method === 'GET' && !file;
  async function status(terminal: string | undefined, uploaded: boolean) {
    const state = photoState(terminal, uploaded);
    let phoneConnected = !!(await optionalFile(connected));
    if (!phoneConnected && phoneStatusRequest) {
      try { await writeFile(connected, '', { flag: 'wx', mode: 0o600 }); }
      catch (error) { if (!missing(error, 'EEXIST')) throw error; }
      phoneConnected = true;
    }
    // The handset can match the desktop receipt to the ciphertext of its own draft after a reload.
    const receivedDigest = phoneStatusRequest && state === 'received' ? terminal : undefined;
    return Response.json({ kind: meta.kind, state, phoneConnected, expiresAt: meta.expiresAt, receivedDigest }, { headers });
  }

  if (request.method === 'DELETE') {
    await publish(dir, 'terminal', 'cancel');
    await rm(blob, { force: true });
    return new Response(null, { status: 204, headers });
  }

  const initial = await receipt(dir);
  photoState(initial, false);
  if (request.method === 'PUT') {
    if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/octet-stream') {
      throw new RelayError(415, 'Format de transfert invalide.');
    }
    if (uploads >= 4) throw new RelayError(429, 'Le transfert est occupé. Réessayez dans un instant.');
    uploads++;
    try {
      const data = await bytes(request, maxFileBytes, meta.expiresAt);
      if (data.length <= 28) throw new RelayError(400, 'Photo chiffrée incomplète.');
      assertActive(meta.expiresAt);
      const sum = digest(data);
      if (initial) { requireSame(initial, sum); return status(initial, true); }
      const added = await publish(dir, 'photo', data);
      const existing = added ? null : await optionalFile(blob);
      const terminal = await receipt(dir);
      if (terminal) {
        await rm(blob, { force: true });
        photoState(terminal, true);
        requireSame(terminal, sum);
      } else if (!added) {
        if (!existing) throw new RelayError(409, 'Le transfert a changé. Réessayez.');
        requireSame(digest(existing), sum);
      }
      return status(terminal, true);
    } finally { uploads--; }
  }

  if (request.method === 'PATCH') {
    if (initial) return status(initial, true);
    const data = await optionalFile(blob);
    if (data) await publish(dir, 'terminal', digest(data));
    const terminal = await receipt(dir);
    if (!terminal) throw new RelayError(409, 'Aucune photo à confirmer.');
    await rm(blob, { force: true });
    return status(terminal, true);
  }

  if (file) {
    if (initial) throw new RelayError(410, 'La photo a déjà été reçue.');
    const data = await optionalFile(blob);
    if (!data) throw new RelayError(409, 'La photo est en attente.');
    return new Response(new Uint8Array(data), { headers: { ...headers, 'Content-Type': 'application/octet-stream' } });
  }
  let uploaded = false;
  try { await stat(blob); uploaded = true; }
  catch (error) { if (!missing(error, 'ENOENT')) throw error; }
  return status(await receipt(dir), uploaded);
}

export async function relayResponse(action: () => Promise<Response>) {
  try { return await action(); }
  catch (error) {
    const known = error instanceof RelayError ? error :
      missing(error, 'ENOENT') ? new RelayError(410, 'Ce QR code a expiré.') :
        new RelayError(503, 'Le relais de capture est temporairement indisponible.');
    return Response.json({ message: known.message }, { status: known.status, headers });
  }
}

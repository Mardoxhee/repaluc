'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, Smartphone, X } from 'lucide-react';
import { getAuthToken } from '../utils/authFetch';
import { captureEndpoint, captureRequest, decryptCapture, newCaptureKey, readCaptureStatus, type CaptureKind } from '../utils/phoneCapture';
import { saveReceivedPhoneCapture } from '../utils/saveReceivedPhoneCapture';

type Pairing = { id: string; desktopToken: string; phoneToken: string; key: string; expiresAt: number };
type Props = { victimId: number; kind: CaptureKind; onSaved: () => void; onClose: () => void };

function readPairing(storageKey: string): Pairing | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(storageKey) || 'null') as Pairing | null;
    if (value?.id && value.key && value.phoneToken && value.desktopToken && value.expiresAt > Date.now()) return value;
    sessionStorage.removeItem(storageKey);
  } catch { /* The open dialog also works when session storage is unavailable. */ }
  return null;
}

function storePairing(storageKey: string, pairing: Pairing | null) {
  try {
    if (pairing) sessionStorage.setItem(storageKey, JSON.stringify(pairing));
    else sessionStorage.removeItem(storageKey);
  } catch { /* Reload recovery is optional, the photo goes into IndexedDB. */ }
}

async function pairingStorageKey(token: string, victimId: number, kind: CaptureKind) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return ['capture-telephone', btoa(String.fromCharCode(...new Uint8Array(digest))), victimId, kind].join(':');
}

export default function PhoneCaptureDialog({ victimId, kind, onSaved, onClose }: Props) {
  const [qr, setQr] = useState('');
  const [phoneConnected, setPhoneConnected] = useState(false);
  const [showCodeAgain, setShowCodeAgain] = useState(false);
  const qrVisible = qr && (!phoneConnected || showCodeAgain);
  const [message, setMessage] = useState('Préparation du QR code…');
  const [done, setDone] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const onSavedRef = useRef(onSaved);
  const onCloseRef = useRef(onClose);
  const session = useRef<{ pairing: Pairing; storageKey: string } | null>(null);
  const committed = useRef(false);
  const acquiring = useRef(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => { onSavedRef.current = onSaved; onCloseRef.current = onClose; }, [onSaved, onClose]);

  function close() {
    // Once the local write starts, let it finish before deciding whether to cancel.
    if (acquiring.current) return;
    abort.current?.abort();
    const active = session.current;
    if (active) {
      const { storageKey, pairing } = active;
      if (committed.current) {
        // An unacknowledged receipt can also be resumed by reopening the dialog.
        void captureRequest(captureEndpoint(pairing.id), pairing.desktopToken, { method: 'PATCH', keepalive: true })
          .then(() => storePairing(storageKey, null)).catch(() => {});
      } else {
        storePairing(storageKey, null);
        void captureRequest(captureEndpoint(pairing.id), pairing.desktopToken, { method: 'DELETE', keepalive: true }).catch(() => {});
      }
    }
    onCloseRef.current();
  }

  useEffect(() => {
    const previous = document.activeElement;
    closeButton.current?.focus();
    function keydown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        close();
      }
      if (event.key === 'Tab') {
        const buttons = panel.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
        if (!buttons?.length) return;
        const first = buttons[0], last = buttons[buttons.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    }
    window.addEventListener('keydown', keydown, true);
    return () => {
      window.removeEventListener('keydown', keydown, true);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    abort.current = controller;
    let timer: ReturnType<typeof setTimeout>;
    let expiryTimer: ReturnType<typeof setTimeout>;
    let cachedFile: File | undefined;
    setDone(false);
    setFailed(false);
    setQr('');
    setPhoneConnected(false);
    setShowCodeAgain(false);
    setMessage('Préparation du QR code…');

    async function start() {
      if (!window.crypto?.subtle) throw new Error('Ouvrez l’application en HTTPS pour utiliser la capture par téléphone.');
      const token = getAuthToken();
      if (!token) throw new Error('Connectez-vous sur cet ordinateur pour créer un lien de capture.');
      const storageKey = await pairingStorageKey(token, victimId, kind);
      let pairing = readPairing(storageKey);
      if (!pairing) {
        const response = await captureRequest('/api/capture-telephone', token, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ victimId, kind }), signal,
        });
        const created = await response.json();
        pairing = { ...created, key: newCaptureKey() } as Pairing;
        if (signal.aborted) {
          void captureRequest(captureEndpoint(pairing.id), pairing.desktopToken, { method: 'DELETE', keepalive: true }).catch(() => {});
          return;
        }
        storePairing(storageKey, pairing);
      }
      if (signal.aborted) return;
      const current = pairing;
      session.current = { storageKey, pairing: current };
      function expire() {
        // The write may be committing as the link expires. Report its actual result.
        if (acquiring.current) {
          expiryTimer = setTimeout(expire, 150);
          return;
        }
        controller.abort();
        clearTimeout(timer);
        session.current = null;
        storePairing(storageKey, null);
        setQr('');
        setDone(committed.current);
        setFailed(!committed.current);
        setMessage(committed.current
          ? 'Photo enregistrée sur cet ordinateur. Le délai de confirmation au téléphone a expiré.'
          : 'Ce QR code a expiré. Vous pouvez en créer un nouveau.');
      }
      expiryTimer = setTimeout(expire, Math.max(0, current.expiresAt - Date.now()));
      const url = new URL('/capture-telephone', window.location.origin);
      url.hash = new URLSearchParams({ id: current.id, p: current.phoneToken, k: current.key }).toString();
      const { toDataURL } = await import('qrcode');
      const qrImage = await toDataURL(url.href, { width: 300, margin: 4 });
      if (signal.aborted) return;
      const endpoint = captureEndpoint(current.id);
      const finish = () => {
        clearTimeout(expiryTimer);
        storePairing(storageKey, null);
        session.current = null;
        setDone(true);
        setQr('');
        setMessage('Photo enregistrée sur cet ordinateur. Vous pouvez la synchroniser depuis les réglages.');
      };

      async function poll() {
        if (signal.aborted) return;
        try {
          if (current.expiresAt <= Date.now() || getAuthToken() !== token) {
            throw Object.assign(new Error('Ce lien de capture a expiré ou la session a changé.'), { status: 410 });
          }
          const status = await readCaptureStatus(current.id, current.desktopToken, signal);
          if (signal.aborted) return;
          if (status.kind !== kind) throw Object.assign(new Error('Le type de photo reçu est incorrect.'), { status: 409 });
          if (status.state === 'received') {
            finish();
            if (!committed.current) { committed.current = true; onSavedRef.current(); }
            return;
          }
          if (status.state === 'waiting') {
            setPhoneConnected(!!status.phoneConnected);
            setQr(qrImage);
            setMessage(status.phoneConnected
              ? 'Téléphone connecté. Confirmez l’envoi de la photo sur le téléphone et gardez cette fenêtre ouverte.'
              : 'Scannez ce QR code avec l’appareil photo du téléphone.');
          } else if (status.state === 'uploaded') {
            setQr('');
            if (!committed.current) {
              setMessage('Réception de la photo sur cet ordinateur…');
              if (!cachedFile) {
                const response = await captureRequest(endpoint + '?file=1', current.desktopToken, { signal });
                const envelope = await response.blob();
                const photo = await decryptCapture(envelope, current.key).catch(() => {
                  throw Object.assign(new Error('La photo reçue est illisible. Créez un nouveau QR code pour la reprendre.'), { status: 422 });
                });
                const ext = photo.type === 'image/jpeg' ? 'jpg' : photo.type.split('/')[1];
                cachedFile = new File([photo], 'capture-' + current.id + '.' + ext, { type: photo.type });
              }
              if (signal.aborted) return;
              if (getAuthToken() !== token) throw Object.assign(new Error('La session de cet ordinateur a changé.'), { status: 401 });
              acquiring.current = true;
              try {
                await saveReceivedPhoneCapture(victimId, kind, cachedFile, current.id);
                committed.current = true;
              } finally { acquiring.current = false; }
              if (signal.aborted) return;
              onSavedRef.current();
            }
            setMessage('Photo enregistrée sur cet ordinateur. Confirmation au téléphone…');
            await captureRequest(endpoint, current.desktopToken, { method: 'PATCH', signal });
            if (!signal.aborted) finish();
            return;
          }
        } catch (error) {
          if (signal.aborted) return;
          const code = (error as { status?: number }).status;
          if (code && [401, 403, 404, 409, 410, 422].includes(code)) {
            clearTimeout(expiryTimer);
            if (code === 422) void captureRequest(endpoint, current.desktopToken, { method: 'DELETE' }).catch(() => {});
            storePairing(storageKey, null);
            session.current = null;
            setQr('');
            if (committed.current) {
              setDone(true);
              setMessage('Photo enregistrée sur cet ordinateur. Le téléphone n’a pas pu recevoir la confirmation.');
            } else {
              setFailed(true);
              setMessage(error instanceof Error ? error.message : 'Le lien de capture est indisponible.');
            }
            return;
          }
          const reason = error instanceof Error ? error.message : 'Connexion interrompue';
          setMessage((committed.current ? 'Photo enregistrée. Confirmation en attente. ' : 'Réception en attente. ') + reason + ' — Nouvel essai automatique.');
        }
        if (!signal.aborted) timer = setTimeout(poll, 2500);
      }
      await poll();
    }

    // Deferring until mount settles avoids a second creation in React Strict Mode.
    timer = setTimeout(() => void start().catch(error => {
      if (!signal.aborted) {
        setFailed(true);
        setMessage(error instanceof Error ? error.message : 'Impossible de préparer la capture.');
      }
    }), 0);
    return () => { controller.abort(); clearTimeout(timer); clearTimeout(expiryTimer); };
  }, [victimId, kind, attempt]);

  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-4" onClick={event => event.stopPropagation()}>
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby="phone-capture-title" className="max-h-[90dvh] w-full max-w-sm overflow-y-auto rounded-lg bg-white p-5 shadow-xl">
        <div className="flex items-start gap-3">
          <Smartphone className="mt-1 h-5 w-5 shrink-0 text-blue-600" aria-hidden="true" />
          <div className="flex-1"><h2 id="phone-capture-title" className="font-bold text-gray-900">Prendre une photo avec le téléphone</h2>
            <p className="mt-1 text-sm text-gray-600">{kind === 'portrait' ? 'Photo de la victime' : 'Pièce d’identité'}</p></div>
          <button ref={closeButton} type="button" onClick={close} aria-label="Fermer" className="rounded p-1 text-gray-500 hover:bg-gray-100"><X size={20} /></button>
        </div>
        {qrVisible && <img src={qr} alt="QR code à scanner sur le téléphone" width={300} height={300} className="mx-auto mt-3 h-auto max-w-full" />}
        <div className="mt-4 flex items-start gap-2 text-sm text-gray-700" role="status">
          {done && <CheckCircle2 size={18} className="shrink-0 text-green-700" />}<p>{message}</p>
        </div>
        {qrVisible && <p className="mt-2 text-xs text-gray-500">Gardez cette fenêtre ouverte pendant la prise de vue. Le lien est valable 15 minutes.</p>}
        {qrVisible && ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname) && <p className="mt-2 text-sm text-amber-800">Pour scanner depuis un autre appareil, ouvrez l’application sur une adresse HTTPS accessible au téléphone.</p>}
        {qr && phoneConnected && <button type="button" aria-expanded={showCodeAgain} onClick={() => setShowCodeAgain(value => !value)} className="mt-3 text-sm font-medium text-blue-700 underline">
          {showCodeAgain ? 'Masquer le QR code' : 'Réafficher le QR code'}
        </button>}
        <div className="mt-5 flex justify-end gap-2 border-t border-gray-200 pt-3">
          {failed && <button type="button" onClick={() => setAttempt(value => value + 1)} className="rounded bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700">Réessayer</button>}
          <button type="button" onClick={close} className="rounded border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">{done || failed ? 'Fermer' : 'Annuler'}</button>
        </div>
      </div>
    </div>, document.body,
  );
}

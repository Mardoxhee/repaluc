'use client';

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Camera, CheckCircle2, Download, ImagePlus, LoaderCircle } from 'lucide-react';
import { captureEndpoint, captureRequest, decryptCapture, encryptCapture, readCaptureStatus, type CaptureStatus } from '@/app/utils/phoneCapture';
import { readDraft, removeDraft, saveDraft, type PhoneDraft } from './captureDraft';
import { preparePhoto } from './preparePhoto';

type Invitation = { id: string; token: string; key: string };

function invitationFromAddress(): Invitation | null {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const id = params.get('id') || '';
  const token = params.get('p') || '';
  const key = params.get('k') || '';
  const secret = /^[\w-]{43}$/;
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id) || !secret.test(token) || !secret.test(key)) return null;
  return { id, token, key };
}

const primary = 'inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-primary px-5 py-3 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-60';
const secondary = 'inline-flex min-h-12 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50';

function CaptureForm({ invitation }: { invitation: Invitation }) {
  const { id, token, key } = invitation;
  const [status, setStatus] = useState<CaptureStatus | null>(null);
  const [draft, setDraft] = useState<PhoneDraft>();
  const [photo, setPhoto] = useState<Blob>();
  const [preview, setPreview] = useState('');
  const [actionError, setActionError] = useState('');
  const [networkError, setNetworkError] = useState('');
  const error = networkError || actionError;
  const [unavailable, setUnavailable] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [refreshCount, setRefreshCount] = useState(0);
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const locked = useRef(false);

  useEffect(() => {
    let active = true;
    async function restore() {
      if (!window.crypto?.subtle) {
        setActionError('Ouvrez le lien de capture en HTTPS pour pouvoir transmettre la photo de façon sécurisée.');
        return;
      }
      try {
        const saved = await readDraft(id);
        if (saved) {
          const image = await decryptCapture(saved.encrypted, key);
          if (!active) return;
          setDraft(saved);
          setPhoto(image);
        }
        if (active) setReady(true);
      } catch {
        if (active) setActionError('La photo locale est inaccessible. Rouvrez le lien dans le même navigateur et autorisez le stockage sur cet appareil.');
      }
    }
    void restore();
    return () => { active = false; };
  }, [id, key]);

  useEffect(() => {
    if (!photo) { setPreview(''); return; }
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  const refresh = useCallback(() => setRefreshCount((count) => count + 1), []);
  const awaitingReceipt = Boolean(draft?.accepted || status?.state === 'uploaded');
  useEffect(() => {
    if (!ready || unavailable) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      setChecking(true);
      const timeout = setTimeout(() => {
        if (controller.signal.aborted) return;
        controller.abort();
        setChecking(false);
        setNetworkError('Le relais met du temps à répondre. Vérifiez la connexion puis réessayez.');
      }, 15_000);
      try {
        const current = await readCaptureStatus(id, token, controller.signal);
        if (controller.signal.aborted) return;
        setStatus(current);
        setNetworkError('');
        if (current.state !== 'received' && (awaitingReceipt || current.state === 'uploaded')) {
          timer = setTimeout(check, 2500);
        } else if (current.state === 'waiting') {
          // Recheck expiry on an idle camera without repeatedly polling the relay.
          timer = setTimeout(check, Math.max(1000, current.expiresAt - Date.now() + 500));
        }
      } catch (cause) {
        if (controller.signal.aborted) return;
        const code = (cause as { status?: number } | null)?.status;
        if (code && [401, 403, 404, 410].includes(code)) {
          setUnavailable(true);
          setNetworkError('Ce QR code a expiré ou a été fermé depuis l’ordinateur. Scannez un nouveau QR code.');
        } else {
          setNetworkError('Le transfert est inaccessible. Vérifiez la connexion puis réessayez.');
        }
      } finally {
        clearTimeout(timeout);
        if (!controller.signal.aborted) setChecking(false);
      }
    }
    void check();
    window.addEventListener('online', refresh);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener('online', refresh);
    };
  }, [id, token, refreshCount, refresh, ready, unavailable, awaitingReceipt]);

  const received = status?.state === 'received' && (!draft || draft.accepted);
  useEffect(() => {
    if (!received || !draft) return;
    let active = true;
    void removeDraft(id).then(() => {
      if (active) { setDraft(undefined); setPhoto(undefined); }
    }).catch(() => {
      if (active) setActionError('La photo a été reçue. La copie temporaire reste sur le téléphone.');
    });
    return () => { active = false; };
  }, [id, draft, received]);

  async function selectPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !status || status.state !== 'waiting' || locked.current) return;
    locked.current = true;
    setBusy(true);
    setActionError('');
    try {
      const image = await preparePhoto(file);
      const encrypted = await encryptCapture(image, key);
      const next = { id, kind: status.kind, expiresAt: status.expiresAt, encrypted, submitted: false, accepted: false };
      await saveDraft(next);
      setPhoto(image);
      setDraft(next);
    } catch (cause) {
      setActionError(cause instanceof Error && cause.name === 'Error' ? cause.message : 'Impossible de conserver la photo sur cet appareil. Vérifiez l’espace disponible puis reprenez la photo.');
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  async function sendPhoto() {
    if (!draft || !status || unavailable || locked.current) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60_000);
    locked.current = true;
    setBusy(true);
    setActionError('');
    try {
      // Commit the intent before sending so a reload can retry the exact same bytes.
      const pending = { ...draft, submitted: true };
      await saveDraft(pending);
      setDraft(pending);
      await captureRequest(captureEndpoint(id), token, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: pending.encrypted,
        signal: controller.signal,
      });
      const accepted = { ...pending, accepted: true };
      await saveDraft(accepted);
      setDraft(accepted);
      refresh();
    } catch (cause) {
      const code = (cause as { status?: number } | null)?.status;
      if (code === 409) {
        setConflict(true);
        setActionError('Une autre photo a déjà été envoyée avec ce QR code. Votre photo est conservée sur ce téléphone.');
      } else if (code && [401, 403, 404, 410].includes(code)) {
        setUnavailable(true);
        setActionError('Ce QR code a expiré ou a été fermé. Vous pouvez enregistrer la photo puis scanner un nouveau QR code.');
      } else {
        setActionError(code && cause instanceof Error ? cause.message : 'Le transfert a été interrompu. Votre photo est conservée sur ce téléphone.');
      }
    } finally {
      clearTimeout(timeout);
      locked.current = false;
      setBusy(false);
    }
  }

  const kind = status?.kind || draft?.kind;
  const occupied = Boolean(draft && !draft.submitted && status && status.state !== 'waiting');
  const canChoose = status?.state === 'waiting' && !draft?.submitted && !unavailable && !busy;
  const canSend = draft && status && !draft.accepted && !unavailable && !occupied && !conflict && !busy;
  const showReceipt = !received && !error && (draft?.accepted || (!draft && status?.state === 'uploaded'));

  return (
    <>
      <h1 className="text-2xl font-bold text-slate-900">
        {kind === 'identity' ? 'Pièce d’identité' : kind === 'portrait' ? 'Photo de la victime' : 'Photo depuis le téléphone'}
      </h1>
      {received ? (
        <div role="status" className="mt-5 flex items-start gap-3 rounded-lg bg-emerald-50 p-4 text-emerald-800">
          <CheckCircle2 className="shrink-0" size={22} /><p>La photo est enregistrée sur l’ordinateur. Vous pouvez fermer cette page.</p>
        </div>
      ) : (
        <>
          {canChoose && !draft && <p className="mt-2 text-sm text-slate-600">Prenez la photo, puis vérifiez-la avant de l’envoyer à l’ordinateur.</p>}
          {preview && <img src={preview} alt="Aperçu de la photo prise" className="mt-5 max-h-[50dvh] w-full rounded-lg border border-slate-200 bg-slate-50 object-contain" />}
          <input ref={camera} type="file" accept="image/*" capture="environment" hidden aria-label="Prendre une photo" onChange={selectPhoto} />
          <input ref={gallery} type="file" accept="image/*" hidden aria-label="Choisir une image" onChange={selectPhoto} />
          <div className="mt-5 grid gap-2">
            {canSend && <button className={primary} onClick={sendPhoto}>{draft.submitted ? 'Réessayer l’envoi' : 'Utiliser cette photo'}</button>}
            {canChoose && <button className={draft ? secondary : primary} onClick={() => camera.current?.click()}><Camera size={18} />{draft ? 'Reprendre la photo' : 'Prendre une photo'}</button>}
            {canChoose && !draft && <button className={secondary} onClick={() => gallery.current?.click()}><ImagePlus size={18} />Choisir dans la galerie</button>}
          </div>
          {(busy || (!error && !status)) && <p role="status" className="mt-3 flex items-center gap-2 text-sm text-slate-600"><LoaderCircle size={18} className="animate-spin" />{busy ? 'Traitement en cours…' : 'Vérification du QR code…'}</p>}
          {showReceipt && <p role="status" className="mt-3 text-sm text-slate-700">Photo transmise. En attente de l’enregistrement sur l’ordinateur…</p>}
          {occupied && <p className="mt-3 text-sm text-slate-700">Ce QR code a déjà servi pour une autre photo. Vous pouvez récupérer votre photo ici.</p>}
        </>
      )}
      {error && <div role="alert" className="mt-4 space-y-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
        <p>{error}</p>
        {networkError && ready && !unavailable && !conflict && <button className="font-semibold underline" disabled={checking || busy} onClick={refresh}>Vérifier la connexion</button>}
      </div>}
      {preview && !received && (error || unavailable || occupied || conflict) && <a className={secondary + ' mt-3 w-full'} href={preview} download="photo.jpg"><Download size={18} />Enregistrer la photo sur le téléphone</a>}
    </>
  );
}

export default function PhoneCapturePage() {
  const [invitation, setInvitation] = useState<Invitation | null | undefined>();
  useEffect(() => {
    const openInvitation = () => setInvitation(invitationFromAddress());
    openInvitation();
    window.addEventListener('hashchange', openInvitation);
    return () => window.removeEventListener('hashchange', openInvitation);
  }, []);
  return (
    <main className="min-h-dvh bg-slate-50 px-4 py-6 text-slate-800 sm:py-12">
      <section className="mx-auto max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
        <p className="mb-4 border-b border-slate-200 pb-3 text-sm font-bold text-primary">FONOPS</p>
        {invitation ? <CaptureForm key={invitation.id + invitation.token + invitation.key} invitation={invitation} />
          : <p role="status">{invitation === null ? 'Scannez le QR code affiché sur l’ordinateur dans la fiche de la victime.' : 'Ouverture de la capture…'}</p>}
      </section>
    </main>
  );
}

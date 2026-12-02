'use client';

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Camera, CheckCircle2, Download, ImagePlus, LoaderCircle } from 'lucide-react';
import { decryptCapture, encryptCapture, matchesReceivedPhoto, newCaptureKey, readCaptureStatus, type CaptureStatus } from '@/app/utils/phoneCapture';
import { readDraft, removeDraft, saveDraft, saveOrReuseUploadVariant, storageMessage, type PhoneDraft } from './captureDraft';
import { preparePhoto } from './preparePhoto';
import { sendPhotoWithSizeRecovery } from './sendPhoto';
import { withDeviceDeadline } from './deviceDeadline';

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
  const [durable, setDurable] = useState(false);
  const [variantInMemory, setVariantInMemory] = useState(false);
  const [photo, setPhoto] = useState<Blob>();
  const [preview, setPreview] = useState('');
  const [actionError, setActionError] = useState('');
  const [networkError, setNetworkError] = useState('');
  const [restoreError, setRestoreError] = useState('');
  const [restoreCount, setRestoreCount] = useState(0);
  const error = actionError || networkError || restoreError;
  const [unavailable, setUnavailable] = useState(false);
  const [ready, setReady] = useState(false);
  const [step, setStep] = useState('');
  const busy = Boolean(step);
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const [retryFile, setRetryFile] = useState<File>();
  const [checking, setChecking] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [sizeRejected, setSizeRejected] = useState(false);
  const [refreshCount, setRefreshCount] = useState(0);
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const locked = useRef(false);
  const storageReadable = useRef(false);

  useEffect(() => {
    let active = true;
    async function restore() {
      setRestoreError('');
      setReady(false);
      storageReadable.current = false;
      if (!window.crypto?.subtle) {
        setRestoreError('Ouvrez le lien de capture en HTTPS pour pouvoir transmettre la photo de façon sécurisée.');
        return;
      }
      try {
        const saved = await readDraft(id);
        if (!active) return;
        if (saved) {
          const image = await withDeviceDeadline(decryptCapture(saved.encrypted, key), 20_000, 'Le téléphone ne parvient pas à relire la photo conservée. Réessayez.');
          if (!active) return;
          setDraft(saved);
          setPhoto(image);
          setDurable(true);
        }
        storageReadable.current = true;
        setReady(true);
      } catch (cause) {
        if (!active) return;
        setRestoreError(storageMessage(cause) + ' Vous pouvez prendre une photo ou réessayer de récupérer la copie locale.');
        setReady(true);
      }
    }
    void restore();
    return () => { active = false; storageReadable.current = false; };
  }, [id, key, restoreCount]);

  useEffect(() => {
    if (!photo) { setPreview(''); return; }
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  const refresh = useCallback(() => setRefreshCount((count) => count + 1), []);
  const awaitingReceipt = Boolean(draft?.accepted || status?.state === 'uploaded');
  useEffect(() => {
    if (unavailable || !window.crypto?.subtle) return;
    let active = true;
    let controller: AbortController;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      controller = new AbortController();
      setChecking(true);
      try {
        const current = await readCaptureStatus(id, token, controller.signal);
        if (!active) return;
        setStatus(current);
        setNetworkError('');
        if (current.state !== 'received' && (awaitingReceipt || current.state === 'uploaded')) {
          timer = setTimeout(check, 2500);
        } else if (current.state === 'waiting') {
          timer = setTimeout(check, Math.max(1000, current.expiresAt - Date.now() + 500));
        }
      } catch (cause) {
        if (!active) return;
        const code = (cause as { status?: number } | null)?.status;
        if (code && [401, 403, 404, 410].includes(code)) {
          setUnavailable(true);
          setNetworkError('Ce QR code a expiré ou a été fermé depuis l’ordinateur. Scannez un nouveau QR code.');
        } else {
          setNetworkError(code ? 'Le relais de capture répond HTTP ' + code + '. Vérifiez la connexion puis réessayez.'
            : 'Le relais de capture ne répond pas. Vérifiez la connexion puis réessayez.');
          timer = setTimeout(check, 6000);
        }
      } finally {
        if (active) setChecking(false);
      }
    }
    void check();
    const resume = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', refresh);
    return () => {
      active = false;
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [id, token, refreshCount, refresh, unavailable, awaitingReceipt]);

  const receivedDigest = status?.state === 'received' ? status.receivedDigest : undefined;
  useEffect(() => {
    if (!receivedDigest || !draft || draft.accepted) return;
    let active = true;
    // A reload or a lost PUT response can leave a perfectly good draft without a local receipt.
    const originalMatches = () => matchesReceivedPhoto(draft.encrypted, receivedDigest);
    const check = draft.uploadVariant
      ? matchesReceivedPhoto(draft.uploadVariant, receivedDigest).then(matches => matches || originalMatches())
      : originalMatches();
    void withDeviceDeadline(check, 15_000, 'Vérification interrompue.')
      .then(matches => {
        if (!active) return;
        if (matches) {
          setActionError('');
          setConflict(false);
          setDraft({ ...draft, submitted: true, accepted: true });
        } else {
          setConflict(true);
          setActionError('L’ordinateur a reçu une autre photo pour ce QR code. Vous pouvez enregistrer celle-ci et ouvrir un nouveau QR code.');
        }
      }).catch(() => {
        if (active) setActionError('Le téléphone n’a pas pu vérifier le reçu. Appuyez sur « Vérifier cet envoi ».');
      });
    return () => { active = false; };
  }, [draft, receivedDigest]);

  const received = ready && status?.state === 'received' && (!draft || draft.accepted);
  useEffect(() => {
    if (!received || !draft || !durable) return;
    let active = true;
    void removeDraft(draft).then(() => {
      if (active) { setDraft(undefined); setPhoto(undefined); }
    }).catch(() => {
      if (active) setActionError('La photo a été reçue. La copie temporaire reste sur le téléphone.');
    });
    return () => { active = false; };
  }, [draft, durable, received]);

  function selectPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) void prepareSelected(file);
  }

  async function prepareSelected(file: File) {
    if (!ready || !status || status.state !== 'waiting' || unavailable || locked.current) return;
    locked.current = true;
    setActionError('');
    setRetryFile(file);
    setStep('Préparation de la photo…');
    try {
      const image = await preparePhoto(file);
      setStep('Chiffrement de la photo…');
      const encrypted = await withDeviceDeadline(encryptCapture(image, key), 20_000, 'Le chiffrement de la photo a pris trop de temps. Réessayez.');
      const next: PhoneDraft = { id, kind: status.kind, expiresAt: status.expiresAt, revision: newCaptureKey(), encrypted, submitted: false, accepted: false };
      let saved = false;
      // A failed restore can hide an earlier photo for this QR. Leave it intact.
      if (storageReadable.current) {
        setStep('Enregistrement de la photo sur ce téléphone…');
        try {
          await saveDraft(next);
          saved = true;
        } catch {
          // The prepared ciphertext can still be sent from this tab.
        }
      }
      setPhoto(image);
      setDraft(next);
      setDurable(saved);
      setVariantInMemory(false);
      setRestoreError('');
      setRetryFile(undefined);
      setSizeRejected(false);
    } catch (cause) {
      setActionError(storageMessage(cause));
    } finally {
      locked.current = false;
      setStep('');
    }
  }

  async function sendPhoto() {
    if (!draft || !photo || !status || unavailable || locked.current) return;
    locked.current = true;
    setActionError('');
    setSizeRejected(false);
    setStep('Envoi de la photo à l’ordinateur…');
    setUploadPercent(null);
    let outgoing = { ...draft, submitted: true };
    let canSaveVariant = durable && !variantInMemory;
    setDraft(outgoing);
    try {
      const result = await sendPhotoWithSizeRecovery(id, token, outgoing.uploadVariant ?? outgoing.encrypted, (loaded, total) => {
        setUploadPercent(Math.min(100, Math.floor(100 * loaded / total)));
        setStep(loaded === total ? 'Photo envoyée. Vérification de la réponse du relais…' : 'Envoi de la photo à l’ordinateur…');
      }, async limit => {
        setUploadPercent(null);
        setStep('Le serveur demande un fichier plus petit. Réduction de la même photo…');
        let image: Blob;
        try {
          image = await preparePhoto(photo, limit);
        } catch (cause) {
          const reason = cause instanceof Error ? cause.message : 'Impossible de préparer une copie plus petite.';
          const sentKiB = Math.ceil((outgoing.uploadVariant ?? outgoing.encrypted).size / 1024);
          throw Object.assign(new Error('Le serveur a refusé la photo de ' + sentKiB + ' Kio (HTTP 413). ' + reason), { status: 413 });
        }
        let variant = await withDeviceDeadline(encryptCapture(image, key), 20_000, 'Le chiffrement de la copie réduite a pris trop de temps.');
        if (canSaveVariant) {
          try {
            variant = await saveOrReuseUploadVariant(outgoing, variant, limit);
          } catch {
            canSaveVariant = false;
            setVariantInMemory(true);
          }
        }
        outgoing = { ...outgoing, uploadVariant: variant };
        setDraft(outgoing);
        return variant;
      });
      if (result === 'accepted') setDraft({ ...outgoing, accepted: true });
      else setStatus(result);
    } catch (cause) {
      const code = (cause as { status?: number } | null)?.status;
      if (code === 409) {
        setConflict(true);
        setActionError('Une autre photo a déjà été envoyée avec ce QR code (HTTP 409). Vous pouvez enregistrer celle-ci et ouvrir un nouveau QR code.');
      } else if (code && [401, 403, 404, 410].includes(code)) {
        setUnavailable(true);
        setActionError('Ce lien est indisponible (HTTP ' + code + '). Enregistrez la photo sur le téléphone puis scannez un nouveau QR code.');
      } else if (code === 413) {
        setSizeRejected(true);
        const detail = cause instanceof Error ? cause.message : 'La photo dépasse la limite du serveur (HTTP 413).';
        setActionError(detail + ' Vous pouvez enregistrer la photo affichée et réessayer après ajustement de la limite du serveur.');
      } else {
        setActionError(cause instanceof Error ? cause.message : 'L’envoi a été interrompu. Vous pouvez réessayer depuis cet onglet.');
      }
    } finally {
      locked.current = false;
      setStep('');
      setUploadPercent(null);
      refresh();
    }
  }

  const kind = status?.kind || draft?.kind;
  const verifyUpload = status && status.state !== 'waiting' && !draft?.accepted;
  const canChoose = ready && status?.state === 'waiting' && (!draft?.submitted || sizeRejected) && !unavailable && !busy;
  const canSend = !retryFile && draft && status && !draft.accepted && !unavailable && !conflict && !busy;
  const showReceipt = !busy && !received && !error && (draft?.accepted || status?.state === 'uploaded');

  return (
    <>
      <h1 className="text-2xl font-bold text-slate-900">
        {kind === 'identity' ? 'Pièce d’identité' : kind === 'portrait' ? 'Photo de la victime' : 'Photo depuis le téléphone'}
      </h1>
      {received ? (
        <div role="status" className="mt-5 flex items-start gap-3 rounded-lg bg-emerald-50 p-4 text-emerald-800">
          <CheckCircle2 className="shrink-0" size={22} /><p>{!draft && restoreError
            ? 'L’ordinateur a reçu une photo pour ce QR code. Le téléphone n’a pas pu relire sa copie pour la vérifier.'
            : 'La photo est enregistrée sur l’ordinateur. Vous pouvez fermer cette page.'}</p>
        </div>
      ) : (
        <>
          {canChoose && !draft && <p className="mt-2 text-sm text-slate-600">Prenez la photo, puis vérifiez-la avant de l’envoyer à l’ordinateur.</p>}
          {preview && !retryFile && <img src={preview} alt="Aperçu de la photo prise" className="mt-5 max-h-[50dvh] w-full rounded-lg border border-slate-200 bg-slate-50 object-contain" />}
          {draft && !durable && <p role="status" className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            La photo est disponible uniquement dans cet onglet. Gardez-le ouvert jusqu’à la confirmation sur l’ordinateur ou enregistrez une copie sur le téléphone.
          </p>}
          {durable && variantInMemory && <p role="status" className="mt-3 text-sm text-amber-800">La copie réduite est dans cet onglet. Gardez-le ouvert jusqu’à la confirmation de l’ordinateur.</p>}
          <input ref={camera} type="file" accept="image/*" capture="environment" hidden aria-label="Prendre une photo" onChange={selectPhoto} />
          <input ref={gallery} type="file" accept="image/*" hidden aria-label="Choisir une image" onChange={selectPhoto} />
          <div className="mt-5 grid gap-2">
            {canSend && <button className={primary} onClick={sendPhoto}>{verifyUpload ? 'Vérifier cet envoi' : draft.submitted ? 'Réessayer l’envoi' : 'Envoyer à l’ordinateur'}</button>}
            {canChoose && <button className={draft ? secondary : primary} onClick={() => camera.current?.click()}><Camera size={18} />{draft ? 'Reprendre la photo' : 'Prendre une photo'}</button>}
            {canChoose && (!draft || sizeRejected || retryFile) && <button className={secondary} onClick={() => gallery.current?.click()}><ImagePlus size={18} />Choisir dans la galerie</button>}
          </div>
          {(busy || (!error && (!ready || !status))) && <div className="mt-3 space-y-2 text-sm text-slate-600">
            <p role="status" className="flex items-center gap-2"><LoaderCircle size={18} className="shrink-0 animate-spin" />
              {step || (status ? 'Ouverture du stockage sur ce téléphone…' : 'Vérification du QR code…')}
            </p>
            {uploadPercent !== null && <div className="flex items-center gap-2">
              <progress value={uploadPercent} max={100} className="w-full" aria-label="Envoi de la photo" /> <span>{uploadPercent}%</span>
            </div>}
          </div>}
          {showReceipt && <p role="status" className="mt-3 text-sm text-slate-700">Photo reçue par le relais. Gardez la fenêtre de capture ouverte sur l’ordinateur pour terminer l’enregistrement.</p>}
        </>
      )}
      {error && <div role="alert" className="mt-4 space-y-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
        <p>{error}</p>
        {restoreError && !draft && !busy && window.crypto?.subtle && <button className="font-semibold underline" onClick={() => { setReady(false); setRestoreCount(value => value + 1); }}>Réessayer le stockage</button>}
        {retryFile && canChoose && <button className="font-semibold underline" onClick={() => void prepareSelected(retryFile)}>Réessayer la préparation</button>}
        {!restoreError && !actionError && networkError && !unavailable && !conflict && <button className="font-semibold underline" disabled={checking || busy} onClick={refresh}>Vérifier la connexion</button>}
      </div>}
      {preview && !received && (!durable || error || unavailable || conflict) && <a className={secondary + ' mt-3 w-full'} href={preview} download="photo.jpg"><Download size={18} />Enregistrer la photo sur le téléphone</a>}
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

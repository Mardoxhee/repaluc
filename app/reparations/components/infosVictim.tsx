import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, DollarSign, FileText, User, MapPin, Calendar, Shield, Check, UserCircle, FolderOpen, Loader2, RefreshCw, X, Eye, Download, Smartphone } from 'lucide-react';
import Swal from 'sweetalert2';
import dynamic from 'next/dynamic';
import { isOnline } from '@/app/utils/victimsCache';
import { savePendingVictimPhoto, getLatestVictimPhoto } from '@/app/utils/victimPhotosCache';
import { authenticatedFetch } from '@/app/utils/authFetch';
import { campDetailsFromVariables } from '@/app/utils/campDetails';
import { getVictimBirthInfo } from '../utils/victimBirthInfo';
import { readImageDataUrl } from '@/app/utils/saveReceivedPhoneCapture';

const PhoneCaptureDialog = dynamic(() => import('@/app/components/PhoneCaptureDialog'), { ssr: false });

interface InfosVictimProps {
    victim: {
        id: number;
        nom?: string;
        dateNaissance?: string;
        lieuNaissance?: string;
        age?: number;
        sexe?: string;
        categorie?: string;
        nationalite?: string;
        etatMatrimonial?: string;
        adresse?: string;
        commune?: string;
        province?: string;
        territoire?: string;
        village?: string;
        provinceOrigine?: string;
        communeOrigine?: string;
        territoireOrigine?: string;
        villageOrigine?: string;
        groupement?: string;
        nomPere?: string;
        nomMere?: string;
        provinceIncident?: string;
        communeIncident?: string;
        territoireIncident?: string;
        lieuIncident?: string;
        dateIncident?: string;
        typeViolation?: string;
        prejudicesSubis?: string;
        status?: string;
        dossier?: string;
        prejudiceFinal?: string;
        indemnisation?: number;
        reparations?: string;
        comment?: string;
        commentaire?: string;
        avatar?: string;
        photo?: string | null;
        isDirect?: boolean;
        programme?: string;
        variablesSpecifiques?: {
            AGE?: string | null;
            CAMP?: string | null;
            LOCALITE?: string | null;
            "VICTIME OU PAS"?: string | null;
            "NUMÉRO DU MÉNAGE"?: string | null;
            "NUMÉRO BLOC DU MÉNAGE"?: string | null;
            [key: string]: string | null | undefined;
        };
    };
    onDeletePhoto?: () => Promise<boolean> | boolean;
}

const getSpecificValue = (
    variables: InfosVictimProps['victim']['variablesSpecifiques'],
    keys: string[]
) => {
    if (!variables) return undefined;

    for (const key of keys) {
        const value = variables[key];
        if (value !== null && value !== undefined && String(value).trim() !== '') {
            return String(value).trim();
        }
    }

    return undefined;
};

const isMinioResolverUrl = (value?: string | null) => {
    if (!value) return false;
    try {
        return new URL(value, typeof window === 'undefined' ? 'https://localhost' : window.location.origin).pathname.includes('/minio/files/');
    } catch {
        return value.includes('/minio/files/');
    }
};

const InfosVictim: React.FC<InfosVictimProps> = ({ victim, onDeletePhoto }) => {
    const {
        id,
        nom,
        age,
        sexe,
        categorie,
        nationalite,
        etatMatrimonial,
        adresse,
        commune,
        province,
        territoire,
        village,
        provinceOrigine,
        communeOrigine,
        territoireOrigine,
        villageOrigine,
        groupement,
        nomPere,
        nomMere,
        provinceIncident,
        communeIncident,
        territoireIncident,
        lieuIncident,
        dateIncident,
        typeViolation,
        programme,
        status,
        dossier,
        prejudiceFinal,
        indemnisation,
        reparations,
        comment,
        commentaire,
        avatar,
        photo,
    } = victim;
    const birthInfo = getVictimBirthInfo(victim);
    const { isDirect } = victim;
    const campName = getSpecificValue(victim.variablesSpecifiques, ['CAMP', 'NOM DU CAMP/ SITE', 'NOM DU CAMP/SITE', 'NOM DU SITE']);
    const locality = getSpecificValue(victim.variablesSpecifiques, ['LOCALITE', 'LOCALITÉ']);
    const householdNumber = getSpecificValue(victim.variablesSpecifiques, ['NUMÉRO DU MÉNAGE', 'NUMERO DU MENAGE']);
    const householdBlock = getSpecificValue(victim.variablesSpecifiques, ['NUMÉRO BLOC DU MÉNAGE', 'NUMERO BLOC DU MENAGE']);
    const { nomAbris: shelterName, numeroAbris: shelterNumber, nomConjoint, nombreEnfants, nomsEnfants } =
        campDetailsFromVariables(victim.variablesSpecifiques);
    const familyFields = [
        ['Nom du conjoint ou de la conjointe', nomConjoint],
        ['Nombre d’enfants', nombreEnfants],
        ['Noms des enfants', nomsEnfants],
    ].filter(([, value]) => value !== '');
    const declaredAge = getSpecificValue(victim.variablesSpecifiques, ['AGE']);
    const householdHead = getSpecificValue(victim.variablesSpecifiques, ['NOM DU CHEF DE MENAGE', 'NOM DU CHEF DE MÉNAGE']);
    const tanganyikaGroup = getSpecificValue(victim.variablesSpecifiques, ['GROUPES_TANGANYIKA']);
    const hasCampInformation = Boolean(
        campName ||
        locality ||
        householdNumber ||
        householdBlock ||
        shelterName ||
        shelterNumber ||
        familyFields.length ||
        declaredAge ||
        householdHead ||
        tanganyikaGroup
    );

    // Deux références pour distinguer caméra et galerie
    const cameraInputRef = useRef<HTMLInputElement | null>(null);
    const galleryInputRef = useRef<HTMLInputElement | null>(null);
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);

    const [localPhotoPreview, setLocalPhotoPreview] = useState<{ url: string; pending: boolean } | null>(null);
    const [showPhoneCapture, setShowPhoneCapture] = useState(false);
    const [photoRevision, setPhotoRevision] = useState(0);
    const refreshPhonePhoto = useCallback(() => setPhotoRevision(revision => revision + 1), []);
    const closePhoneCapture = useCallback(() => setShowPhoneCapture(false), []);
    const [savingPhoto, setSavingPhoto] = useState(false);
    const [remoteResolvedSrc, setRemoteResolvedSrc] = useState<string | null>(null);
    const [isResolvingRemote, setIsResolvingRemote] = useState(false);
    const [isImageLoaded, setIsImageLoaded] = useState(false);

    const [showPhotoPreview, setShowPhotoPreview] = useState(false);

    const [showCamera, setShowCamera] = useState(false);
    const [facingMode, setFacingMode] = useState<'user' | 'environment'>('environment');
    const [stream, setStream] = useState<MediaStream | null>(null);
    const [capturedDataUrl, setCapturedDataUrl] = useState<string | null>(null);

    const openFilePicker = useCallback((ref: React.RefObject<HTMLInputElement | null>) => {
        const input = ref.current;
        if (!input) {
            void Swal.fire({
                icon: 'error',
                title: 'Impossible d\'ouvrir le sélecteur',
                text: "Le champ de sélection de fichier n'est pas disponible sur cet appareil.",
                confirmButtonColor: '#901c67',
            });
            return;
        }

        try {
            // Permet de re-sélectionner le même fichier
            input.value = '';

            // Certains navigateurs exposent showPicker() (plus fiable que click())
            const anyInput = input as unknown as { showPicker?: () => void };
            if (typeof anyInput.showPicker === 'function') {
                anyInput.showPicker();
                return;
            }

            input.click();
        } catch {
            void Swal.fire({
                icon: 'error',
                title: 'Action non supportée',
                text: "Votre navigateur bloque l'ouverture automatique du sélecteur. Essayez sur un autre navigateur/appareil.",
                confirmButtonColor: '#901c67',
            });
        }
    }, []);

    const photoIsDirectUrl = !!photo && (photo.startsWith('data:') || (photo.startsWith('http') && !isMinioResolverUrl(photo)));
    const displayedPhoto =
        (localPhotoPreview?.pending ? localPhotoPreview.url : null) ||
        (photoIsDirectUrl ? photo : null) ||
        remoteResolvedSrc ||
        localPhotoPreview?.url ||
        avatar;

    const downloadBlob = async (blob: Blob, filename: string) => {
        const url = URL.createObjectURL(blob);
        try {
            const a = document.createElement('a');
            a.href = url;
            a.download = filename || 'photo';
            document.body.appendChild(a);
            a.click();
            a.remove();
        } finally {
            URL.revokeObjectURL(url);
        }
    };

    const handleDownloadPhoto = async () => {
        try {
            if (!displayedPhoto) {
                await Swal.fire({
                    icon: 'warning',
                    title: 'Aucune photo',
                    text: 'Aucune photo disponible pour cette victime.',
                    confirmButtonColor: '#901c67'
                });
                return;
            }

            if (!isOnline() && !(displayedPhoto.startsWith('data:'))) {
                await Swal.fire({
                    icon: 'warning',
                    title: 'Hors ligne',
                    text: 'Téléchargement impossible hors ligne (photo non disponible en cache).',
                    confirmButtonColor: '#901c67'
                });
                return;
            }

            const resp = await authenticatedFetch(displayedPhoto);
            if (!resp.ok) throw new Error(`Téléchargement échoué (${resp.status})`);
            const blob = await resp.blob();

            const mime = blob.type || '';
            const ext = mime.includes('png') ? 'png' : (mime.includes('webp') ? 'webp' : 'jpg');
            const filename = `photo_victime_${id}.${ext}`;
            await downloadBlob(blob, filename);
        } catch (err: any) {
            await Swal.fire({
                icon: 'error',
                title: 'Téléchargement impossible',
                text: err?.message || 'Impossible de télécharger la photo.',
                confirmButtonColor: '#901c67'
            });
        }
    };

    useEffect(() => {
        // Les dataURL (photo capturée / IDB) peuvent ne pas déclencher onLoad de façon fiable sur certains devices,
        // ce qui laisse l'image en opacity-0. On force donc l'état "loaded" pour les dataURL.
        if (displayedPhoto && displayedPhoto.startsWith('data:')) {
            setIsImageLoaded(true);
        } else {
            setIsImageLoaded(false);
        }
    }, [displayedPhoto]);

    const stopStream = useCallback((s: MediaStream | null) => {
        if (!s) return;
        for (const track of s.getTracks()) track.stop();
    }, []);

    const startCamera = useCallback(async () => {
        if (typeof window === 'undefined') return;

        if (!window.isSecureContext) {
            throw new Error('La caméra nécessite HTTPS (ou localhost).');
        }
        if (!navigator?.mediaDevices?.getUserMedia) {
            throw new Error('Ce navigateur ne supporte pas l\'accès caméra.');
        }

        stopStream(stream);
        setStream(null);

        const constraints: MediaStreamConstraints = {
            video: { facingMode },
            audio: false,
        };

        const nextStream = await navigator.mediaDevices.getUserMedia(constraints);
        setStream(nextStream);

        const video = videoRef.current;
        if (video) {
            video.srcObject = nextStream;

            await new Promise<void>((resolve) => {
                const onLoaded = () => {
                    video.removeEventListener('loadedmetadata', onLoaded);
                    resolve();
                };
                video.addEventListener('loadedmetadata', onLoaded);
                setTimeout(() => {
                    video.removeEventListener('loadedmetadata', onLoaded);
                    resolve();
                }, 1200);
            });

            await video.play().catch(() => undefined);
        }
    }, [facingMode, stopStream, stream]);

    useEffect(() => {
        if (!showCamera) return;

        let cancelled = false;

        const run = async () => {
            try {
                await startCamera();
            } catch (e: any) {
                if (cancelled) return;
                setShowCamera(false);
                await Swal.fire({
                    icon: 'error',
                    title: 'Caméra indisponible',
                    text: e?.message || 'Impossible d\'accéder à la caméra',
                    confirmButtonColor: '#901c67'
                });
            }
        };

        run();

        return () => {
            cancelled = true;
            stopStream(stream);
            setStream(null);
            setCapturedDataUrl(null);
            if (videoRef.current) videoRef.current.srcObject = null;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [showCamera, facingMode]);

    useEffect(() => {
        let cancelled = false;

        const loadLocalPhoto = async () => {
            try {
                const latest = await getLatestVictimPhoto(id);
                if (!cancelled) {
                    setLocalPhotoPreview(latest?.photoDataUrl ? { url: latest.photoDataUrl, pending: !latest.synced } : null);
                }
            } catch {
                // ignore
            }
        };

        loadLocalPhoto();
        return () => {
            cancelled = true;
        };
    }, [id, photoRevision]);

    const takePhotoFromVideo = useCallback(async () => {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (!video || !canvas) return;

        const width = video.videoWidth || 1280;
        const height = video.videoHeight || 720;
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(video, 0, 0, width, height);

        const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
        setCapturedDataUrl(dataUrl);
    }, []);

    useEffect(() => {
        let cancelled = false;
        setRemoteResolvedSrc(null);
        setIsResolvingRemote(false);

        const resolveRemote = async () => {
            if (!photo) return;
            if (photo.startsWith('data:')) {
                setRemoteResolvedSrc(photo);
                return;
            }

            if (photo.startsWith('http') && !isMinioResolverUrl(photo)) {
                setRemoteResolvedSrc(photo);
                return;
            }

            if (!isOnline()) return;
            const baseUrl = (process.env.NEXT_PUBLIC_API_BASE_URL || '').replace(/\/$/, '');
            if (!baseUrl) return;

            try {
                setIsResolvingRemote(true);
                const endpoint = isMinioResolverUrl(photo)
                    ? (photo.startsWith('http') ? photo : `${baseUrl}${photo.startsWith('/') ? '' : '/'}${photo}`)
                    : `${baseUrl}/minio/files/${photo.split('/').map(encodeURIComponent).join('/')}`;
                const response = await authenticatedFetch(endpoint);
                if (!response.ok) return;
                const data = await response.json();
                const candidates = [data?.url, data?.data?.url, data?.data?.src, data?.src, data?.data?.data?.url];
                const src = candidates.find((candidate): candidate is string => typeof candidate === 'string' && /^https?:\/\//i.test(candidate));
                if (!cancelled && src) {
                    setRemoteResolvedSrc(src);
                }
            } catch {
                // ignore
            } finally {
                if (!cancelled) setIsResolvingRemote(false);
            }
        };

        resolveRemote();
        return () => {
            cancelled = true;
        };
    }, [photo]);

    const persistPhoto = useCallback(async (dataUrl: string) => {
        setSavingPhoto(true);
        try {
            await savePendingVictimPhoto(id, dataUrl);
            setLocalPhotoPreview({ url: dataUrl, pending: true });

            await Swal.fire({
                icon: 'success',
                title: 'Photo enregistrée avec succès',
                text: 'La photo est conservée sur cet appareil. Pensez à la synchroniser dans Réglages dès que vous serez dans une zone couverte par Internet.',
                confirmButtonColor: '#901c67',
            });
        } catch (err: any) {
            await Swal.fire({
                icon: 'error',
                title: 'Enregistrement impossible',
                text: err?.message || "Impossible d'enregistrer la photo sur cet appareil.",
                confirmButtonColor: '#901c67',
            });
            throw err;
        } finally {
            setSavingPhoto(false);
        }
    }, [id]);

    const closeCamera = useCallback(() => {
        setShowCamera(false);
        stopStream(stream);
        setStream(null);
        setCapturedDataUrl(null);
        if (videoRef.current) videoRef.current.srcObject = null;
    }, [stopStream, stream]);

    const useCapturedPhoto = useCallback(async () => {
        if (!capturedDataUrl) return;
        await persistPhoto(capturedDataUrl);
        closeCamera();
    }, [capturedDataUrl, closeCamera, persistPhoto]);

    const handlePhotoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        try {
            await persistPhoto(await readImageDataUrl(file));
        } catch (err: any) {
            await Swal.fire({
                icon: 'error',
                title: 'Erreur',
                text: err?.message || 'Impossible d\'enregistrer la photo',
                confirmButtonColor: '#901c67'
            });
        } finally {
            // Réinitialiser les deux inputs pour permettre de re-sélectionner le même fichier
            if (cameraInputRef.current) cameraInputRef.current.value = '';
            if (galleryInputRef.current) galleryInputRef.current.value = '';
        }
    };

    return (
        <div className="bg-white text-gray-900 max-w-5xl mx-auto print:max-w-none relative">
            {/* Header */}
            <div className="border-b-2 border-gray-800 pb-4 mb-6">
                <h1 className="text-2xl font-bold text-gray-800 text-center tracking-wide">
                    FICHE INDIVIDUELLE DE VICTIME
                </h1>
                <p className="text-center text-gray-600 text-sm mt-1">
                    Document officiel - Confidentiel
                </p>
            </div>

            {/* Main Content */}
            <div className="grid grid-cols-12 gap-6">
                {/* Left Column - Photo & Key Info */}
                <div className="col-span-12 md:col-span-4">
                    <div className="border border-gray-300 p-4 mb-4">
                        {displayedPhoto ? (
                            <div className="w-32 h-32 mx-auto relative">
                                {!isImageLoaded && (
                                    <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-gray-100 to-gray-200 border border-gray-400 rounded-lg">
                                        <Loader2 className="w-6 h-6 text-gray-500 animate-spin" />
                                    </div>
                                )}
                                <img
                                    src={displayedPhoto}
                                    alt="Photo d'identité"
                                    className={`w-32 h-32 object-cover border border-gray-400 mx-auto block rounded-lg ${isImageLoaded ? 'opacity-100' : 'opacity-0'}`}
                                    onLoad={() => setIsImageLoaded(true)}
                                    onError={() => setIsImageLoaded(true)}
                                />
                            </div>
                        ) : (
                            <div className="w-32 h-32 mx-auto flex items-center justify-center bg-gradient-to-br from-gray-100 to-gray-200 border border-gray-400 rounded-lg">
                                <UserCircle className="w-20 h-20 text-gray-400" />
                            </div>
                        )}
                        <p className="text-xs text-gray-500 text-center mt-2">Photo d'identité</p>

                        <div className="mt-2 flex items-center justify-center gap-2">
                            <button
                                type="button"
                                onClick={() => setShowPhotoPreview(true)}
                                disabled={!displayedPhoto}
                                className="px-3 py-2 text-xs rounded border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-2"
                                title="Afficher la photo en grand"
                            >
                                <Eye size={14} />
                                Afficher
                            </button>

                        </div>

                        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                            <button
                                type="button"
                                onClick={() => {
                                    setFacingMode('environment');
                                    setShowCamera(true);
                                }}
                                disabled={savingPhoto}
                                className="px-3 py-2 text-xs rounded bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-2"
                                title="Prendre une photo"
                            >
                                <Camera size={14} />
                                Prendre photo
                            </button>

                            <button
                                type="button"
                                onClick={() => openFilePicker(galleryInputRef)}
                                disabled={savingPhoto}
                                className="px-3 py-2 text-xs rounded bg-gray-100 text-gray-800 hover:bg-gray-200 disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-2"
                                title="Charger une photo"
                            >
                                <FolderOpen size={14} />
                                Charger photo
                            </button>

                            <button
                                type="button"
                                onClick={() => setShowPhoneCapture(true)}
                                disabled={savingPhoto}
                                className="px-3 py-2 text-xs rounded border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-50 inline-flex items-center gap-2"
                            >
                                <Smartphone size={14} aria-hidden="true" />
                                Prendre la photo avec mon téléphone
                            </button>

                            {displayedPhoto && onDeletePhoto && (
                                <button
                                    type="button"
                                    onClick={async () => {
                                        const deleted = await onDeletePhoto();
                                        if (!deleted) return;
                                        setLocalPhotoPreview(null);
                                        setRemoteResolvedSrc(null);
                                        setIsImageLoaded(false);
                                    }}
                                    disabled={savingPhoto}
                                    className="px-3 py-2 text-xs rounded bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed"
                                    title="Supprimer la photo"
                                >
                                    Supprimer
                                </button>
                            )}
                        </div>

                        <input
                            ref={galleryInputRef}
                            type="file"
                            accept="image/*"
                            className="sr-only"
                            onChange={handlePhotoSelected}
                        />
                        <input
                            ref={cameraInputRef}
                            type="file"
                            accept="image/*"
                            capture="environment"
                            className="sr-only"
                            onChange={handlePhotoSelected}
                        />
                    </div>

                    {showPhoneCapture && (
                        <PhoneCaptureDialog key={id} victimId={id} kind="portrait" onSaved={refreshPhonePhoto} onClose={closePhoneCapture} />
                    )}

                    {showCamera && (
                        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
                            <div className={`bg-white w-full ${capturedDataUrl ? 'max-w-5xl' : 'max-w-2xl'} rounded-lg overflow-hidden shadow-xl`}>
                                <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200">
                                    <div className="text-sm font-semibold text-gray-800">Caméra</div>
                                    <button
                                        type="button"
                                        onClick={closeCamera}
                                        className="p-2 rounded hover:bg-gray-100 text-gray-600"
                                        title="Fermer"
                                    >
                                        <X size={18} />
                                    </button>
                                </div>

                                <div className="p-4 space-y-3">
                                    <div className={`grid gap-3 ${capturedDataUrl ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'}`}>
                                        <div className="space-y-1">
                                            <div className="text-xs font-medium text-gray-600">Aperçu caméra</div>
                                            <div className="w-full aspect-video bg-black rounded overflow-hidden">
                                                <video ref={videoRef} className="w-full h-full object-contain" playsInline muted />
                                                <canvas ref={canvasRef} className="hidden" />
                                            </div>
                                        </div>

                                        {capturedDataUrl && (
                                            <div className="space-y-1">
                                                <div className="text-xs font-medium text-gray-600">Photo capturée</div>
                                                <div className="w-full aspect-video bg-black rounded overflow-hidden">
                                                    <img src={capturedDataUrl} alt="Capture" className="w-full h-full object-contain" />
                                                </div>
                                            </div>
                                        )}
                                    </div>

                                    <div className="flex flex-wrap items-center justify-end gap-2">
                                        <button
                                            type="button"
                                            onClick={() => setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'))}
                                            className="px-3 py-2 text-sm rounded border border-gray-300 text-gray-700 hover:bg-gray-50"
                                        >
                                            Changer caméra
                                        </button>
                                        <button
                                            type="button"
                                            onClick={takePhotoFromVideo}
                                            className="px-3 py-2 text-sm rounded bg-blue-600 text-white hover:bg-blue-700"
                                        >
                                            Capturer
                                        </button>
                                        <button
                                            type="button"
                                            onClick={useCapturedPhoto}
                                            disabled={!capturedDataUrl || savingPhoto}
                                            className="px-3 py-2 text-sm rounded bg-green-600 text-white hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-2"
                                        >
                                            {savingPhoto ? <Loader2 className="animate-spin" size={16} /> : null}
                                            Utiliser
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {showPhotoPreview && displayedPhoto && (
                        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
                            <div className="bg-white w-full max-w-4xl rounded-lg overflow-hidden shadow-xl">
                                <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200">
                                    <h3 className="text-sm font-semibold text-gray-800">Photo de profil</h3>
                                    <button
                                        type="button"
                                        onClick={() => setShowPhotoPreview(false)}
                                        className="p-2 rounded hover:bg-gray-100 text-gray-600"
                                        title="Fermer"
                                    >
                                        <X size={18} />
                                    </button>
                                </div>
                                <div className="p-3">
                                    <div className="w-full h-[70vh] bg-black rounded overflow-hidden">
                                        <img src={displayedPhoto} alt="Photo de profil" className="w-full h-full object-contain" />
                                    </div>
                                    <div className="mt-3 flex items-center justify-end gap-2">
                                        <button
                                            type="button"
                                            onClick={handleDownloadPhoto}
                                            className="px-3 py-2 text-sm rounded border border-gray-300 text-gray-700 hover:bg-gray-50 inline-flex items-center gap-2"
                                        >
                                            <Download size={16} />
                                            Télécharger
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setShowPhotoPreview(false)}
                                            className="px-3 py-2 text-sm rounded border border-gray-300 text-gray-700 hover:bg-gray-50"
                                        >
                                            Fermer
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Status Badges (inchangé) */}
                    <div className="space-y-3 mb-6">
                        <div className="border border-gray-300 p-3">
                            <div className="flex items-center gap-2 mb-2">
                                <Shield className="text-gray-600" size={14} />
                                <span className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Type de victime</span>
                            </div>
                            <div className="bg-gray-100 border border-gray-300 px-3 py-2">
                                <span className="text-sm font-medium text-gray-800">{isDirect || "Non spécifié"}</span>
                            </div>
                        </div>
                        <div className="border border-gray-300 p-3">
                            <div className="flex items-center gap-2 mb-2">
                                <User className="text-gray-600" size={14} />
                                <span className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Catégorie</span>
                            </div>
                            <div className="bg-gray-100 border border-gray-300 px-3 py-2">
                                <span className="text-sm font-medium text-gray-800">{categorie || "Non spécifiée"}</span>
                            </div>
                        </div>
                        <div className="border border-gray-300 p-3">
                            <div className="flex items-center gap-2 mb-2">
                                <Shield className="text-gray-600" size={14} />
                                <span className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Type de Violation</span>
                            </div>
                            <div className="bg-gray-100 border border-gray-300 px-3 py-2">
                                <span className="text-sm font-medium text-gray-800">{typeViolation || "Non spécifié"}</span>
                            </div>
                        </div>
                        <div className="border border-gray-300 p-3">
                            <div className="flex items-center gap-2 mb-2">
                                <FileText className="text-gray-600" size={14} />
                                <span className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Programme</span>
                            </div>
                            <div className="bg-gray-100 border border-gray-300 px-3 py-2">
                                <span className="text-sm font-medium text-gray-800">{programme || "Non spécifiés"}</span>
                            </div>
                        </div>
                        <div className="border border-gray-300 p-3">
                            <div className="flex items-center gap-2 mb-2">
                                <Calendar className="text-gray-600" size={14} />
                                <span className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Statut</span>
                            </div>
                            <div className={`border px-3 py-2 ${!status || status === 'non confirmé'
                                ? 'bg-gray-200 border-gray-400 text-gray-700'
                                : 'bg-blue-600 border-blue-600 text-white'
                                }`}>
                                <span className="text-sm font-medium">{status && status !== '' ? status : 'Non confirmé'}</span>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Right Column - Detailed Information (inchangé) */}
                <div className="col-span-12 md:col-span-8">
                    {/* Personal Information */}
                    <div className="mb-6">
                        <div className="bg-blue-600 text-white px-4 py-2 border-b">
                            <h2 className="font-bold text-sm uppercase tracking-wide">1. Informations Personnelles</h2>
                        </div>
                        <div className="border border-gray-300 border-t-0">
                            <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-gray-200">
                                <div className="p-4 space-y-3">
                                    <div className="flex">
                                        <span className="text-sm font-semibold text-gray-600 uppercase flex-shrink-0">Nom :</span>
                                        <span className="text-sm text-gray-800 font-medium ml-2">{nom || "-"}</span>
                                    </div>
                                    <div className="flex">
                                        <span className="text-sm font-semibold text-gray-600 uppercase flex-shrink-0">Âge :</span>
                                        <span className="text-sm text-gray-800 ml-2">{age || "-"}</span>
                                    </div>
                                    <div className="flex">
                                        <span className="text-sm font-semibold text-gray-600 uppercase  flex-shrink-0">Sexe :</span>
                                        <span className="text-sm text-gray-800 ml-2">{sexe || "-"}</span>
                                    </div>
                                    <div className="flex">
                                        <span className="text-sm font-semibold text-gray-600 uppercase  flex-shrink-0">Nationalité :</span>
                                        <span className="text-sm text-gray-800 ml-2">{nationalite || "-"}</span>
                                    </div>
                                </div>
                                <div className="p-4 space-y-3">
                                    <div className="flex">
                                        <span className="text-sm font-semibold text-gray-600 uppercase w-32 flex-shrink-0">Date naissance :</span>
                                        <span className="text-sm text-gray-800 ml-2">{birthInfo.dateNaissance || "-"}</span>
                                    </div>
                                    <div className="flex">
                                        <span className="text-sm font-semibold text-gray-600 uppercase w-32 flex-shrink-0">État civil :</span>
                                        <span className="text-sm text-gray-800">{etatMatrimonial || "-"}</span>
                                    </div>
                                    <div className="flex">
                                        <span className="text-sm font-semibold text-gray-600 uppercase w-32 flex-shrink-0">Nom père :</span>
                                        <span className="text-sm text-gray-800">{nomPere || "-"}</span>
                                    </div>
                                    <div className="flex">
                                        <span className="text-sm font-semibold text-gray-600 uppercase w-32 flex-shrink-0">Nom mère :</span>
                                        <span className="text-sm text-gray-800">{nomMere || "-"}</span>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Address Information */}
                    <div className="mb-6">
                        <div className="bg-blue-600 text-white px-4 py-2 border-b">
                            <h2 className="font-bold text-sm uppercase tracking-wide">2. Adresse de Résidence</h2>
                        </div>
                        <div className="border border-gray-300 border-t-0">
                            <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-gray-200">
                                <div className="p-4 space-y-3">
                                    <div className="flex">
                                        <span className="text-sm font-semibold text-gray-600 uppercase w-24 flex-shrink-0">Adresse :</span>
                                        <span className="text-sm text-gray-800 ml-2">{adresse || "-"}</span>
                                    </div>
                                    <div className="flex">
                                        <span className="text-sm font-semibold text-gray-600 uppercase w-24 flex-shrink-0">Commune :</span>
                                        <span className="text-sm text-gray-800 ml-2">{commune || "-"}</span>
                                    </div>
                                    <div className="flex">
                                        <span className="text-sm font-semibold text-gray-600 uppercase w-24 flex-shrink-0">Province :</span>
                                        <span className="text-sm text-gray-800">{province || "-"}</span>
                                    </div>
                                </div>
                                <div className="p-4 space-y-3">
                                    <div className="flex">
                                        <span className="text-sm font-semibold text-gray-600 uppercase w-28 flex-shrink-0">Territoire :</span>
                                        <span className="text-sm text-gray-800 ">{territoire || "-"}</span>
                                    </div>
                                    <div className="flex">
                                        <span className="text-sm font-semibold text-gray-600 uppercase w-24 flex-shrink-0">Village :</span>
                                        <span className="text-sm text-gray-800 ml-2">{village || "-"}</span>
                                    </div>
                                    <div className="flex">
                                        <span className="text-sm font-semibold text-gray-600 uppercase  flex-shrink-0">Groupement :</span>
                                        <span className="text-sm text-gray-800 ml-2">{groupement || "-"}</span>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Origin Information */}
                    <div className="mb-6">
                        <div className="bg-blue-600 text-white px-4 py-2 border-b">
                            <h2 className="font-bold text-sm uppercase tracking-wide">3. Lieu d'Origine</h2>
                        </div>
                        <div className="border border-gray-300 border-t-0">
                            <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-gray-200">
                                <div className="p-4 space-y-2">
                                    <div className="flex">
                                        <span className="text-sm font-semibold text-gray-600 uppercase w-20 flex-shrink-0">Province :</span>
                                        <span className="text-sm text-gray-800 ml-2">{provinceOrigine || "-"}</span>
                                    </div>
                                    <div className="flex">
                                        <span className="text-sm font-semibold text-gray-600 uppercase w-20 flex-shrink-0">Commune :</span>
                                        <span className="text-sm text-gray-800 ml-2">{communeOrigine || "-"}</span>
                                    </div>
                                </div>
                                <div className="p-4 space-y-2">
                                    <div className="flex">
                                        <span className="text-sm font-semibold text-gray-600 uppercase  flex-shrink-0">Territoire :</span>
                                        <span className="text-sm text-gray-800 ml-2">{territoireOrigine || "-"}</span>
                                    </div>
                                    <div className="flex">
                                        <span className="text-sm font-semibold text-gray-600 uppercase w-20 flex-shrink-0">Village :</span>
                                        <span className="text-sm text-gray-800 ml-2">{villageOrigine || "-"}</span>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Camp Information */}
                    {hasCampInformation && (
                        <div className="mb-6">
                            <div className="bg-blue-600 text-white px-4 py-2 border-b flex items-center">
                                <MapPin className="mr-2 h-4 w-4" />
                                <h2 className="font-bold text-sm uppercase tracking-wide">4. Informations du Camp</h2>
                            </div>
                            <div className="border border-gray-300 border-t-0">
                                <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-gray-200">
                                    <div className="p-4 space-y-3">
                                        {campName && (
                                            <div className="flex">
                                                <span className="text-sm font-semibold text-gray-600 uppercase w-32 flex-shrink-0">Camp :</span>
                                                <span className="text-sm text-gray-800">{campName}</span>
                                            </div>
                                        )}
                                        {locality && (
                                            <div className="flex">
                                                <span className="text-sm font-semibold text-gray-600 uppercase w-32 flex-shrink-0">Localité :</span>
                                                <span className="text-sm text-gray-800">{locality}</span>
                                            </div>
                                        )}
                                        {householdHead && (
                                            <div className="flex">
                                                <span className="text-sm font-semibold text-gray-600 uppercase w-32 flex-shrink-0">Chef ménage :</span>
                                                <span className="text-sm text-gray-800">{householdHead}</span>
                                            </div>
                                        )}
                                        {shelterName && (
                                            <div className="flex">
                                                <span className="text-sm font-semibold text-gray-600 uppercase w-32 flex-shrink-0">Nom abris :</span>
                                                <span className="text-sm text-gray-800">{shelterName}</span>
                                            </div>
                                        )}
                                    </div>
                                    <div className="p-4 space-y-3">
                                        {householdNumber && (
                                            <div className="flex">
                                                <span className="text-sm font-semibold text-gray-600 uppercase w-32 flex-shrink-0">N° Ménage :</span>
                                                <span className="text-sm text-gray-800">{householdNumber}</span>
                                            </div>
                                        )}
                                        {householdBlock && (
                                            <div className="flex">
                                                <span className="text-sm font-semibold text-gray-600 uppercase w-32 flex-shrink-0">N° Bloc :</span>
                                                <span className="text-sm text-gray-800">{householdBlock}</span>
                                            </div>
                                        )}
                                        {shelterNumber && (
                                            <div className="flex">
                                                <span className="text-sm font-semibold text-gray-600 uppercase w-32 flex-shrink-0">N° Abris :</span>
                                                <span className="text-sm text-gray-800">{shelterNumber}</span>
                                            </div>
                                        )}
                                        {familyFields.map(([label, value]) => (
                                            <div key={label} className="flex">
                                                <span className="text-sm font-semibold text-gray-600 uppercase w-32 flex-shrink-0">{label} :</span>
                                                <span className="whitespace-pre-line break-words text-sm text-gray-800">{value}</span>
                                            </div>
                                        ))}
                                        {declaredAge && (
                                            <div className="flex">
                                                <span className="text-sm font-semibold text-gray-600 uppercase w-32 flex-shrink-0">Âge déclaré :</span>
                                                <span className="text-sm text-gray-800">{declaredAge} ans</span>
                                            </div>
                                        )}
                                        {tanganyikaGroup && (
                                            <div className="flex">
                                                <span className="text-sm font-semibold text-gray-600 uppercase w-32 flex-shrink-0">Groupe :</span>
                                                <span className="text-sm text-gray-800">{tanganyikaGroup}</span>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Incident Information */}
                    <div className="mb-6">
                        <div className="bg-blue-600 text-white px-4 py-2 border-b">
                            <h2 className="font-bold text-sm uppercase tracking-wide">5. Détails de l'Incident</h2>
                        </div>
                        <div className="border border-gray-300 border-t-0">
                            <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-gray-200">
                                <div className="p-4 space-y-3">
                                    <div className="flex">
                                        <span className="text-sm font-semibold text-gray-600 uppercase w-24 flex-shrink-0">Province :</span>
                                        <span className="text-sm text-gray-800 ml-2">{provinceIncident || "-"}</span>
                                    </div>
                                    <div className="flex">
                                        <span className="text-sm font-semibold text-gray-600 uppercase w-24 flex-shrink-0">Commune :</span>
                                        <span className="text-sm text-gray-800 ml-2">{communeIncident || "-"}</span>
                                    </div>
                                    <div className="flex">
                                        <span className="text-sm font-semibold text-gray-600 uppercase w-24 flex-shrink-0">Territoire :</span>
                                        <span className="text-sm text-gray-800 ml-2">{territoireIncident || "-"}</span>
                                    </div>
                                </div>
                                <div className="p-4 space-y-3">
                                    <div className="flex">
                                        <span className="text-sm font-semibold text-gray-600 uppercase w-20 flex-shrink-0">Lieu :</span>
                                        <span className="text-sm text-gray-800 ml-2">{lieuIncident || "-"}</span>
                                    </div>
                                    <div className="flex">
                                        <span className="text-sm font-semibold text-gray-600 uppercase w-20 flex-shrink-0">Date :</span>
                                        <span className="text-sm text-gray-800 ml-2">{dateIncident || "-"}</span>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Compensation & Final Damage */}
                    <div className="mb-6">
                        <div className="bg-blue-600 text-white px-4 py-2 border-b">
                            <h2 className="font-bold text-sm uppercase tracking-wide">6. Préjudice et Mésure de réparation</h2>
                        </div>
                        <div className="border border-gray-300 border-t-0 p-4">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div>
                                    <div className="flex items-center gap-2 mb-2">
                                        <FileText className="text-gray-600" size={14} />
                                        <span className="text-xs font-semibold text-gray-600 uppercase">Préjudice Final</span>
                                    </div>
                                    <div className="bg-gray-50 border border-gray-200 p-3">
                                        <span className="text-sm text-gray-800">{prejudiceFinal || "Aucun préjudice documenté"}</span>
                                    </div>
                                </div>
                                <div>
                                    <div className="flex items-center gap-2 mb-2">
                                        <DollarSign className="text-gray-600" size={14} />
                                        <span className="text-xs font-semibold text-gray-600 uppercase">Indemnisation</span>
                                    </div>
                                    <div className="bg-gray-50 border border-gray-200 p-3">
                                        <span className="text-sm text-gray-800 font-mono">
                                            {indemnisation ? `${indemnisation} USD` : "Aucune indemnisation"}
                                        </span>
                                    </div>
                                </div>
                            </div>

                            {reparations && (
                                <div className="mt-6">
                                    <h4 className="text-xs font-semibold text-gray-600 uppercase mb-2">Formes de réparations</h4>
                                    <ul className="divide-y divide-gray-100 bg-gray-50 border border-gray-200 rounded-lg">
                                        {reparations.split(',').map((item, idx) => (
                                            <li key={idx} className="flex items-center justify-between px-4 py-2">
                                                <span className="text-sm text-gray-800">{item.trim()}</span>
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Comments */}
                    <div className="mb-6">
                        <div className="bg-blue-600 text-white px-4 py-2 border-b">
                            <h2 className="font-bold text-sm uppercase tracking-wide">7. Observations</h2>
                        </div>
                        <div className="border border-gray-300 border-t-0 p-4">
                            <div className="bg-gray-50 border border-gray-200 p-4 min-h-20">
                                <span className="text-sm text-gray-700 leading-relaxed">
                                    {comment || commentaire || "Aucune observation particulière pour ce dossier."}
                                </span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {/* Footer */}
            <div className="border-t-2 border-blue-600 pt-4 mt-8 text-center">
                <p className="text-xs text-gray-600">
                    Document généré le {new Date().toLocaleDateString('fr-FR')} - Référence: {dossier || 'N/A'}
                </p>
            </div>
        </div>
    );
};

export default InfosVictim;

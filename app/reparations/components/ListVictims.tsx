"use client"
import { progressionProgramme } from '../utils/progressionProgramme';
import React, { useState, useEffect, useContext, useCallback, useMemo } from "react";
import { FetchContext } from "../../context/FetchContext";
import Swal from 'sweetalert2';
import VictimDetailModal from "./VictimDetailModal"
import { Search, Filter, Eye, Users, ChevronLeft, ChevronRight, X, Plus, Check, Stethoscope, FileText, Wifi, WifiOff, AlertCircle, BadgeCheck, Download } from 'lucide-react';
import EvaluationModal from "./EvaluationModal";
import ViewEvaluationModal from "./ViewEvaluationModal";
import { saveVictimsToCache, getVictimsFromCache, isOnline, saveProgress, getProgress } from '../../utils/victimsCache';
import { saveQuestions, isCacheValid, getQuestions } from '../../utils/planVieQuestionsCache';
import { deletePendingVictimPhotosForVictim } from '@/app/utils/victimPhotosCache';
import { savePendingVictimUpdate } from '@/app/utils/victimUpdatesCache';
import { authenticatedFetch } from '@/app/utils/authFetch';
import * as XLSX from 'xlsx';

const CORE_POWERVIZ_URL = process.env.NEXT_PUBLIC_CORE_POWERVIZ;
const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://10.140.0.106:8006';

interface ReglagesProps {
    mockPrejudices: { id: number; nom: string }[];
    mockMesures: { id: number; nom: string }[];
    mockProgrammes: { id: number; nom: string }[];
    mockCategories: { id: number; nom: string }[];
    agentReparation?: string;
    photoNotNull?: boolean;
    mention?: string;
    signedContractsOnly?: boolean;
}

const provincesRDC = [
    "Bas-Uele", "Haut-Uele", "Ituri", "Tshopo", "Mongala", "Nord-Ubangi",
    "Sud-Ubangi", "Équateur", "Tshuapa", "Mai-Ndombe", "Kwilu", "Kwango",
    "Kinshasa", "Kongo Central", "Kasai", "Kasai-Central", "Kasai-Oriental",
    "Lomami", "Sankuru", "Maniema", "Sud-Kivu", "Nord-Kivu", "Tanganyika",
    "Haut-Lomami", "Lualaba", "Haut-Katanga",
];

const getVictimIdKey = (victim: any): string => {
    const id = victim?.id ?? victim?.victimeId ?? victim?.victimId;
    if (typeof id === 'number' && Number.isFinite(id)) return String(id);
    if (typeof id === 'string' && id.trim().length > 0) return id.trim();
    return '';
};

const hasSignedContract = (victim: any, signedContractVictimIds?: Set<string>): boolean => {
    const victimIdKey = getVictimIdKey(victim);
    if (victimIdKey && signedContractVictimIds?.has(victimIdKey)) return true;

    const asArray = (value: any): any[] => Array.isArray(value) ? value : [];
    const nestedContracts = [
        victim?.contrat,
        victim?.contract,
        ...asArray(victim?.contrats),
        ...asArray(victim?.contracts),
    ].filter(Boolean);

    const hasDirectContractMarker = Boolean(
        victim?.contratSigne === true ||
        victim?.contractSigned === true ||
        victim?.hasContrat === true ||
        victim?.hasContract === true ||
        victim?.contratId ||
        victim?.contractId ||
        victim?.dateContrat ||
        victim?.dateSignatureContrat ||
        victim?.signatureContrat
    );

    if (hasDirectContractMarker) return true;

    if (
        victim?.progression?.hasContrat === true ||
        victim?.progression?.hasContract === true ||
        victim?.progression?.hasContratSigne === true ||
        victim?.progression?.hasSignedContract === true
    ) {
        return true;
    }

    return nestedContracts.some((contract: any) => Boolean(
        contract?.id ||
        contract?.dateSignature ||
        contract?.signature ||
        contract?.accepteReparation === true ||
        contract?.metadataContrat
    ));
};

const normalizeApiList = (payload: any): any[] => {
    if (Array.isArray(payload)) return payload;
    if (Array.isArray(payload?.data)) return payload.data;
    if (Array.isArray(payload?.items)) return payload.items;
    if (Array.isArray(payload?.results)) return payload.results;
    return [];
};

const SIGNED_CONTRACT_MENTIONS = ['LUC', 'MPU', 'PECMU'] as const;
const signedContractIdsCache = new Map<string, Set<string>>();

const getSignedContractMention = (mention?: string): string => {
    const normalized = String(mention ?? '').trim().toUpperCase();
    return SIGNED_CONTRACT_MENTIONS.includes(normalized as any) ? normalized : '';
};

const getSignedContractsEndpoint = (mention?: string): string => {
    const normalized = getSignedContractMention(mention);
    return normalized ? `/contrat/${normalized}` : '/contrat';
};

const getContractVictimId = (item: any): number | string | null => {
    const id = item?.victimeId ?? item?.victimId ?? item?.victime?.id ?? item?.victim?.id ?? item?.id;
    if (typeof id === 'number' && Number.isFinite(id)) return id;
    if (typeof id === 'string' && id.trim().length > 0) return id.trim();
    return null;
};

const getVictimFromContractItem = (item: any): any => {
    const nestedVictim = item?.victime ?? item?.victim;
    if (nestedVictim && typeof nestedVictim === 'object') return nestedVictim;
    return item;
};

const contractFilterFieldMap: Record<string, string> = {
    nom: 'victime.nom',
    categorie: 'victime.categorie',
    province: 'victime.province',
    territoire: 'victime.territoire',
    commune: 'victime.commune',
    sexe: 'victime.sexe',
    prejudiceFinal: 'victime.prejudiceFinal',
    indemnisation: 'victime.indemnisation',
};

const buildContractFilters = (rules: FilterRule[]): { champ: string; valeur: string }[] | null => {
    const filters: { champ: string; valeur: string }[] = [];

    for (const rule of rules) {
        if (!rule.value) continue;
        if (rule.operator !== 'equals') return null;

        const champ = contractFilterFieldMap[rule.field];
        if (!champ) return null;

        filters.push({ champ, valeur: rule.value });
    }

    return filters;
};

const buildContractQuery = (page: number, limit: number, filters: { champ: string; valeur: string }[] = []) => {
    const params = new URLSearchParams({
        page: String(page),
        limit: String(Math.min(Math.max(limit, 1), 100)),
    });

    filters.forEach(({ champ, valeur }) => {
        params.append('champ', champ);
        params.append('valeur', valeur);
    });

    return params.toString();
};

const statusOptions = [
    "Confirmé", "Non confirmé", "En traitement", "Décédé", "En attente", "A evaluer", "Evalué", "Contrôlé"
];

const sexeOptions = ["Homme", "Femme"];

interface FilterRule {
    id: string;
    field: string;
    operator: string;
    value: string;
    label: string;
}

interface FilterType {
    status: string;
    category: string;
    startDate: string;
    endDate: string;
}

type VictimTypeFilter = 'all' | 'luc' | 'mpu' | 'pecmu' | 'vdj';
const VDJ_MENTION_VALUE = 'Victimes détenant des décisions de justice définitives';

const victimTypeExportLabels: Record<VictimTypeFilter, string> = {
    all: 'toutes',
    luc: 'luc',
    mpu: 'mpu',
    pecmu: 'pecmu',
    vdj: 'vdj',
};

const victimTypeDisplayLabels: Record<VictimTypeFilter, string> = {
    all: 'Toutes les victimes',
    luc: 'Victimes LUC',
    mpu: 'Victimes MPU',
    pecmu: 'PECMU',
    vdj: 'Victimes détenant des décisions de justice définitives',
};

const prejudiceFinalOptions = [
    "Perte de vie",
    "Perte économique",
    "Préjudice corporel",
    "Violence Sexuelle Liée au Conflit"
];

const filterFields = [
    { key: 'nom', label: 'Nom', type: 'text' },
    { key: 'categorie', label: 'Catégorie', type: 'select', options: [] },
    { key: 'province', label: 'Province', type: 'select', options: provincesRDC },
    { key: 'territoire', label: 'Territoire', type: 'text' },
    { key: 'commune', label: 'Commune', type: 'text' },
    { key: 'sexe', label: 'Sexe', type: 'select', options: sexeOptions },
    { key: 'status', label: 'Statut', type: 'select', options: statusOptions },
    { key: 'prejudiceFinal', label: 'Préjudice Final', type: 'select', options: prejudiceFinalOptions },
    { key: 'age', label: 'Âge', type: 'number' },
    { key: 'typeViolation', label: 'Type de violation', type: 'text' },
    { key: 'dateIncident', label: 'Date incident', type: 'date' },
];

const operators = [
    { key: 'equals', label: 'Égal à', types: ['text', 'select', 'number', 'date'] },
    { key: 'contains', label: 'Contient', types: ['text'] },
    { key: 'startsWith', label: 'Commence par', types: ['text'] },
    { key: 'gt', label: 'Supérieur à', types: ['number', 'date'] },
    { key: 'lt', label: 'Inférieur à', types: ['number', 'date'] },
    { key: 'between', label: 'Entre', types: ['number', 'date'] },
];

const ListVictims: React.FC<ReglagesProps> = ({ mockCategories, agentReparation, photoNotNull, mention, signedContractsOnly }) => {
    // Charger les questions du formulaire plan de vie au démarrage
    useEffect(() => {
        const loadQuestions = async () => {
            try {
                const cached = await getQuestions();
                if (cached) return;

                // Vérifier si le cache est toujours valide (1 jour de cache)
                const cacheValid = await isCacheValid(24 * 60 * 60 * 1000);

                if (cacheValid) return;
                if (!isOnline()) return;
                if (!CORE_POWERVIZ_URL) return;

                if (!cacheValid) {
                    const response = await authenticatedFetch(`${CORE_POWERVIZ_URL}/question/type/plandevie`);
                    if (!response.ok) {
                        throw new Error('Erreur lors du chargement des questions');
                    }
                    const questions = await response.json();
                    await saveQuestions(questions);
                    console.log('Questions du formulaire plan de vie mises en cache');
                }
            } catch (error) {
                console.log('Erreur lors du chargement des questions:', error);
            }
        };

        loadQuestions();
    }, []);
    const [searchTerm, setSearchTerm] = useState<string>("");
    const [victimTypeFilter, setVictimTypeFilter] = useState<VictimTypeFilter>('all');
    const [filters, setFilters] = useState<FilterType>({
        status: "",
        category: "",
        startDate: "",
        endDate: ""
    });
    const [filterRules, setFilterRules] = useState<FilterRule[]>([]);
    const [showFilterBuilder, setShowFilterBuilder] = useState(false);
    const effectiveMention = victimTypeFilter === 'vdj'
        ? ''
        : victimTypeFilter === 'luc' || victimTypeFilter === 'mpu' || victimTypeFilter === 'pecmu'
            ? victimTypeFilter
            : mention?.trim() || '';

    // Fonction pour appliquer les filtres localement sur les données en cache
    const applyLocalFilters = useCallback((data: any[]) => {
        return data.filter(victim => {
            // 1. Filtre par terme de recherche (nom, prénom, référence)
            const matchesSearch = !searchTerm ||
                (victim.nom && victim.nom.toLowerCase().includes(searchTerm.toLowerCase())) ||
                (victim.prenom && victim.prenom.toLowerCase().includes(searchTerm.toLowerCase())) ||
                (victim.postnom && victim.postnom.toLowerCase().includes(searchTerm.toLowerCase())) ||
                (victim.codeUnique && String(victim.codeUnique).toLowerCase().includes(searchTerm.toLowerCase())) ||
                (victim.reference && victim.reference.toLowerCase().includes(searchTerm.toLowerCase()));

            const statusValue = typeof victim?.status === 'string' ? victim.status.trim().toLowerCase() : '';
            const categorieValue = typeof victim?.categorie === 'string' ? victim.categorie.trim().toLowerCase() : '';
            const programmeValue = typeof victim?.programme === 'string' ? victim.programme.trim().toLowerCase() : '';
            const mentionValue = typeof victim?.mention === 'string' ? victim.mention.trim().toLowerCase() : '';
            const selectedMentionValue = effectiveMention.toLowerCase();

            const matchesMention = !selectedMentionValue || mentionValue === selectedMentionValue ||
                progressionProgramme(victim)?.toLowerCase() === selectedMentionValue;
            const agentValue = victim?.agentReparation ?? victim?.variablesSpecifiques?.agentReparation ?? '';
            const matchesAgent = !agentReparation || String(agentValue).toLowerCase().includes(agentReparation.toLowerCase());
            const matchesPhoto = !photoNotNull || Boolean(victim?.photo);

            const matchesVictimType = (() => {
                if (victimTypeFilter === 'all') return true;

                if (victimTypeFilter === 'luc') {
                    return mentionValue === 'luc' || statusValue.includes('luc') || categorieValue.includes('luc') || programmeValue.includes('luc');
                }

                if (victimTypeFilter === 'pecmu') {
                    return (
                        mentionValue === 'pecmu' ||
                        statusValue.includes('pecmu') ||
                        statusValue.includes('prise en charge medicale urgente') ||
                        categorieValue.includes('pecmu') ||
                        programmeValue.includes('pecmu')
                    );
                }

                if (victimTypeFilter === 'mpu') {
                    return (
                        progressionProgramme(victim) === 'MPU' ||
                        statusValue.includes('mpu') ||
                        statusValue.includes('mesure provisoire') ||
                        statusValue.includes('provisoire urgente') ||
                        mentionValue === 'mpu' ||
                        categorieValue.includes('mpu') ||
                        categorieValue.includes('mesure provisoire') ||
                        programmeValue.includes('mpu')
                    );
                }

                if (victimTypeFilter === 'vdj') {
                    return categorieValue === VDJ_MENTION_VALUE.toLowerCase();
                }

                return true;
            })();

            // 2. Filtre par règles dynamiques (filterRules)
            const matchesRules = filterRules.length === 0 || filterRules.every(rule => {
                const value = victim[rule.field];

                if (!value && rule.value) return false;

                switch (rule.operator) {
                    case 'equals':
                        return value === rule.value;
                    case 'contains':
                        return String(value).toLowerCase().includes(String(rule.value).toLowerCase());
                    case 'greaterThan':
                        return Number(value) > Number(rule.value);
                    case 'lessThan':
                        return Number(value) < Number(rule.value);
                    case 'startsWith':
                        return String(value).toLowerCase().startsWith(String(rule.value).toLowerCase());
                    case 'endsWith':
                        return String(value).toLowerCase().endsWith(String(rule.value).toLowerCase());
                    default:
                        return true;
                }
            });

            return matchesSearch && matchesMention && matchesVictimType && matchesRules && matchesAgent && matchesPhoto;
        });
    }, [searchTerm, filterRules, victimTypeFilter, effectiveMention, agentReparation, photoNotNull]);
    const [victims, setVictims] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string>("");
    const [isOffline, setIsOffline] = useState(false);
    const [usingCache, setUsingCache] = useState(false);
    const [showOfflineIndicator, setShowOfflineIndicator] = useState(true);
    const [loadingProgress, setLoadingProgress] = useState({ current: 0, total: 1 });
    const [backgroundLoading, setBackgroundLoading] = useState(false);
    const [hasLoadedInitialData, setHasLoadedInitialData] = useState(false);
    const [incompleteLoadingMessage, setIncompleteLoadingMessage] = useState<string>("");
    const [exporting, setExporting] = useState(false);
    const [meta, setMeta] = useState({
        total: 0,
        page: 1,
        limit: 20,
        totalPages: 0,
        hasNextPage: false,
        hasPreviousPage: false,
    });
    const [showVictimModal, setShowVictimModal] = useState(false);
    const [victimInitialTab, setVictimInitialTab] = useState<'info' | 'progression'>('info');
    const [selectedVictim, setSelectedVictim] = useState<any>(null);

    const handleDeletePhoto = useCallback(async (victimToUpdate: any) => {
        if (!victimToUpdate?.id) return false;

        const res = await Swal.fire({
            icon: 'warning',
            title: 'Supprimer la photo ? ',
            text: 'La photo sera retirée du profil de cette victime.',
            showCancelButton: true,
            confirmButtonText: 'Supprimer',
            cancelButtonText: 'Annuler',
            confirmButtonColor: '#dc2626',
        });

        if (!res.isConfirmed) return false;

        try {
            await deletePendingVictimPhotosForVictim(victimToUpdate.id);
        } catch {
        }

        const updatedVictim = { ...victimToUpdate, photo: null };

        if (!isOnline()) {
            await savePendingVictimUpdate(victimToUpdate.id, { photo: null });
        }

        setVictims((prev) => prev.map((v) => (v.id === victimToUpdate.id ? updatedVictim : v)));
        setSelectedVictim((prev: any) => (prev?.id === victimToUpdate.id ? updatedVictim : prev));

        if (isOnline()) {
            try {
                const doPatch = async (payload: any) => {
                    const response = await authenticatedFetch(`${API_BASE_URL}/victime/${victimToUpdate.id}`, {
                        method: 'PATCH',
                        headers: {
                            'Content-Type': 'application/json',
                        },
                        body: JSON.stringify(payload),
                    });

                    const rawText = await response.text().catch(() => '');
                    let parsed: any = null;
                    try {
                        parsed = rawText ? JSON.parse(rawText) : null;
                    } catch {
                        parsed = rawText;
                    }

                    console.log('[handleDeletePhoto] PATCH /victime response', {
                        status: response.status,
                        ok: response.ok,
                        payload,
                        body: parsed,
                    });

                    return { response, parsed };
                };

                let first = await doPatch({ photo: null });

                if (!first.response.ok) {
                    first = await doPatch({ photo: '' });
                }

                if (!first.response.ok) {
                    await savePendingVictimUpdate(victimToUpdate.id, { photo: null }).catch(() => undefined);
                    await Swal.fire({
                        icon: 'error',
                        title: 'Suppression non enregistrée',
                        text: 'La photo a été retirée localement mais la mise à jour serveur a échoué.',
                        confirmButtonColor: '#901c67'
                    });
                } else {
                    const candidate = (first.parsed && typeof first.parsed === 'object')
                        ? (first.parsed.data ?? first.parsed)
                        : null;

                    if (candidate && typeof candidate === 'object' && 'id' in candidate) {
                        const candidateWithoutPhoto = { ...candidate, photo: null };
                        setVictims((prev) => prev.map((v) => (v.id === victimToUpdate.id ? candidateWithoutPhoto : v)));
                        setSelectedVictim((prev: any) => (prev?.id === victimToUpdate.id ? candidateWithoutPhoto : prev));
                    }

                    const serverPhoto = candidate?.photo;
                    if (serverPhoto != null) {
                        console.warn('[handleDeletePhoto] Le serveur a renvoyé une ancienne photo après suppression', {
                            victimId: victimToUpdate.id,
                            serverPhoto,
                        });
                    }
                }
            } catch {
                await savePendingVictimUpdate(victimToUpdate.id, { photo: null }).catch(() => undefined);
                await Swal.fire({
                    icon: 'error',
                    title: 'Suppression non enregistrée',
                    text: 'La photo a été retirée localement mais la mise à jour serveur a échoué.',
                    confirmButtonColor: '#901c67'
                });
            }
        }

        try {
            const cacheKey = 'all-victims-cache';
            const cached = await getVictimsFromCache(cacheKey);
            if (cached?.data && Array.isArray(cached.data)) {
                const nextData = cached.data.map((v: any) => (v.id === victimToUpdate.id ? { ...v, photo: null } : v));
                await saveVictimsToCache(cacheKey, nextData, cached.meta);
            }
        } catch {
        }

        return true;
    }, []);

    // Fonction pour afficher les détails d'une victime
    const handleViewVictim = useCallback((victim: any) => {
        setSelectedVictim(victim);
        setVictimInitialTab('info');
        setShowVictimModal(true);
    }, []);
    const [showEvaluationModal, setShowEvaluationModal] = useState(false);
    const [selectedVictimForEvaluation, setSelectedVictimForEvaluation] = useState<any | null>(null);
    const [showViewEvaluationModal, setShowViewEvaluationModal] = useState(false);
    const [selectedVictimForView, setSelectedVictimForView] = useState<any | null>(null);
    const [victimsWithEvaluations, setVictimsWithEvaluations] = useState<Set<number>>(new Set());

    const fetchCtx = useContext(FetchContext);
    const [signedContractVictimIds, setSignedContractVictimIds] = useState<Set<string>>(new Set());

    // Update filter fields with categories - useMemo pour éviter recalcul
    const updatedFilterFields = useMemo(() => {
        return filterFields.map(field => {
            if (field.key === 'categorie') {
                return {
                    ...field,
                    options: mockCategories ? mockCategories.map((cat: any) => cat.nom) : []
                };
            }
            return field;
        });
    }, [mockCategories]);

    useEffect(() => {
        let mounted = true;

        const loadSignedContractVictimIds = async () => {
            if (!fetchCtx?.fetcher) return;

            const selectedContractMention = getSignedContractMention(effectiveMention);
            const mentionsToLoad = selectedContractMention
                ? [selectedContractMention]
                : [...SIGNED_CONTRACT_MENTIONS];

            const combinedIds = new Set<string>();
            const missingMentions: string[] = [];

            const persisted = await Promise.all(mentionsToLoad.map(async (contractMention) => ({
                mention: contractMention,
                entry: await getVictimsFromCache(`signed-contract-ids:${contractMention}`),
            })));
            persisted.forEach(({ mention: contractMention, entry }) => {
                if (entry?.data?.length) {
                    const ids = new Set<string>(entry.data.map((row: any) => String(row.id)));
                    signedContractIdsCache.set(contractMention, ids);
                }
            });

            mentionsToLoad.forEach((contractMention) => {
                const cachedIds = signedContractIdsCache.get(contractMention);
                if (cachedIds) {
                    cachedIds.forEach((id) => combinedIds.add(id));
                } else {
                    missingMentions.push(contractMention);
                }
            });

            if (missingMentions.length === 0) {
                if (mounted) setSignedContractVictimIds(combinedIds);
                return;
            }

            if (!isOnline()) {
                if (mounted) setSignedContractVictimIds(combinedIds);
                return;
            }

            try {
                await Promise.all(missingMentions.map(async (contractMention) => {
                    const ids = new Set<string>();
                    const limit = 100;
                    let page = 1;
                    let hasNextPage = true;

                    while (hasNextPage && page <= 1000) {
                        const endpoint = `${getSignedContractsEndpoint(contractMention)}?${buildContractQuery(page, limit)}`;
                        const payload = await fetchCtx.fetcher(endpoint);
                        const rows = normalizeApiList(payload);

                        rows.forEach((item: any) => {
                            const victimId = getContractVictimId(item);
                            if (victimId !== null) ids.add(String(victimId));
                        });

                        const metaPayload = payload?.meta;
                        hasNextPage = Boolean(metaPayload?.hasNextPage);
                        if (!metaPayload && rows.length < limit) hasNextPage = false;
                        page += 1;
                    }

                    signedContractIdsCache.set(contractMention, ids);
                    void saveVictimsToCache(
                        `signed-contract-ids:${contractMention}`,
                        [...ids].map((id) => ({ id })),
                        { total: ids.size, timestamp: Date.now() }
                    );
                    ids.forEach((id) => combinedIds.add(id));
                }));

                mentionsToLoad.forEach((contractMention) => {
                    const ids = signedContractIdsCache.get(contractMention);
                    ids?.forEach((id) => combinedIds.add(id));
                });

                if (mounted) setSignedContractVictimIds(combinedIds);
            } catch (error) {
                console.log('[ListVictims] Impossible de charger les IDs des contrats signés:', error);
                if (mounted) setSignedContractVictimIds(combinedIds);
            }
        };

        loadSignedContractVictimIds();

        return () => {
            mounted = false;
        };
    }, [fetchCtx?.fetcher, effectiveMention]);

    const loadAllPages = useCallback(async (): Promise<void> => {
        if (!fetchCtx?.fetcher) return;

        const cacheKey = 'all-victims-cache';
        const progressKey = 'victims-load-progress';

        try {
            // Vérifier la progression précédente
            const progress = await getProgress(progressKey);
            const cachedData = await getVictimsFromCache(cacheKey);

            // Si on a des données en cache (complètes ou partielles), les afficher immédiatement
            const hasCachedData = cachedData && Array.isArray(cachedData.data) && cachedData.data.length > 0;

            if (hasCachedData) {
                console.log(`[LoadAllPages] ${cachedData.data.length} victimes en cache`);

                // Appliquer les filtres et la recherche sur les données en cache
                const filteredData = applyLocalFilters(cachedData.data);
                console.log(`[LoadAllPages] ${filteredData.length} victimes après filtrage local`);

                // Paginer les résultats filtrés
                const page = meta.page;
                const limit = meta.limit;
                const startIndex = (page - 1) * limit;
                const endIndex = startIndex + limit;
                const paginatedData = filteredData.slice(startIndex, endIndex);

                setVictims(paginatedData);
                setMeta(prev => ({
                    ...prev,
                    page,
                    limit,
                    total: filteredData.length,
                    totalPages: Math.ceil(filteredData.length / limit),
                    hasNextPage: endIndex < filteredData.length,
                    hasPreviousPage: page > 1
                }));

                setUsingCache(true);
                setHasLoadedInitialData(true);
                setLoading(false);
            }

            // Si on est hors ligne
            if (!isOnline()) {
                // Si on a tout téléchargé, on reste sur le cache
                if (progress?.completed) {
                    console.log('[LoadAllPages] Mode hors ligne - utilisation du cache complet');
                    setLoading(false);
                    setIncompleteLoadingMessage("");
                    return;
                }
                // Sinon, impossible de continuer - afficher un message persistant
                console.log('[LoadAllPages] Hors ligne - impossible de charger plus de données');
                const percentage = progress?.lastPage && progress?.totalPages
                    ? Math.round((progress.lastPage / progress.totalPages) * 100)
                    : 0;
                setIncompleteLoadingMessage(
                    `Le chargement des données s'est arrêté à ${percentage}% (page ${progress?.lastPage || 0}/${progress?.totalPages || '?'}). Reconnectez-vous pour continuer.`
                );
                setBackgroundLoading(false);
                setLoading(false);
                return;
            }

            // On est EN LIGNE à partir d'ici
            // Effacer le message de chargement incomplet
            setIncompleteLoadingMessage("");

            // IMPORTANT: Si le chargement est déjà complété, NE PAS relancer la synchronisation
            if (progress?.completed) {
                console.log('[LoadAllPages] Synchronisation déjà terminée - pas de rechargement');
                setBackgroundLoading(false);
                setLoading(false);
                return;
            }

            // Sinon, continuer ou reprendre le chargement avec le spinner
            const startPage = progress?.lastPage ? progress.lastPage + 1 : 1;
            const existingData = cachedData?.data || [];

            console.log(`[LoadAllPages] Démarrage du chargement (page ${startPage}/${progress?.totalPages || '?'})`);

            // Si on a des données en cache, charger en arrière-plan
            if (hasCachedData) {
                console.log('[LoadAllPages] Activation du mode background loading');
                setBackgroundLoading(true);
            } else {
                setLoading(true);
                setBackgroundLoading(true);
                setLoadingProgress({
                    current: Math.max(1, progress?.lastPage || startPage),
                    total: progress?.totalPages || 1
                });
            }

            await loadAllPagesWithResume(cacheKey, progressKey, startPage, existingData);

            console.log('[LoadAllPages] Désactivation du mode background loading');
            setBackgroundLoading(false);

        } catch (error) {
            console.error('[LoadAllPages] Erreur:', error);
            setBackgroundLoading(false);
            setLoading(false);
        }
    }, [fetchCtx?.fetcher, meta.page, meta.limit, applyLocalFilters]);

    // Nouvelle fonction qui gère la reprise du chargement
    const loadAllPagesWithResume = async (
        cacheKey: string,
        progressKey: string,
        startPage: number,
        existingData: any[]
    ): Promise<void> => {
        if (!fetchCtx?.fetcher) {
            setBackgroundLoading(false);
            setLoading(false);
            return;
        }

        try {
            // Charger la première page pour connaître le total
            const firstEndpoint = photoNotNull
                ? '/victime/paginate/photo-not-null'
                : agentReparation
                    ? '/victime/agent-reparation'
                    : '/victime/paginate/filtered';
            const firstPage = await fetchCtx.fetcher(`${firstEndpoint}?page=1&limit=20`);
            if (!firstPage?.data) {
                setBackgroundLoading(false);
                setLoading(false);
                return;
            }

            const totalPages = firstPage.meta?.totalPages || 1;
            let allVictims = [...existingData];

            // Initialiser la progression dès le début
            setLoadingProgress({ current: startPage === 1 ? 1 : startPage - 1, total: totalPages });

            // Si on reprend depuis le début, on réinitialise
            if (startPage === 1) {
                allVictims = [...firstPage.data];
                await saveProgress(progressKey, 1, totalPages, false);

                // Sauvegarder immédiatement la première page
                await saveVictimsToCache(cacheKey, allVictims, {
                    ...firstPage.meta,
                    timestamp: Date.now(),
                    total: allVictims.length,
                    page: 1,
                    limit: 20,
                    totalPages
                });

                // Afficher la première page
                setVictims(firstPage.data);
                setMeta(firstPage.meta);
                setHasLoadedInitialData(true);
                setLoading(false);
            } else {
                console.log(`[Resume] Reprise à partir de la page ${startPage}/${totalPages}`);
                setLoading(false);
            }

            // Charger les pages restantes en arrière-plan
            for (let page = Math.max(2, startPage); page <= totalPages; page++) {
                try {
                    const endpoint = photoNotNull
                        ? '/victime/paginate/photo-not-null'
                        : agentReparation
                            ? '/victime/agent-reparation'
                            : '/victime/paginate/filtered';
                    const response = await fetchCtx.fetcher(`${endpoint}?page=${page}&limit=20`);
                    if (response?.data) {
                        // Ajouter les nouvelles données
                        const startIndex = (page - 1) * 20;
                        allVictims = [
                            ...allVictims.slice(0, startIndex),
                            ...response.data,
                            ...allVictims.slice(startIndex + response.data.length)
                        ];

                        setLoadingProgress({ current: page, total: totalPages });

                        // Sauvegarder progressivement (toutes les 10 pages ou dernière page)
                        if (page % 10 === 0 || page === totalPages) {
                            await saveVictimsToCache(cacheKey, allVictims, {
                                ...firstPage.meta,
                                timestamp: Date.now(),
                                total: allVictims.length,
                                page: 1,
                                limit: 20,
                                totalPages
                            });
                            await saveProgress(progressKey, page, totalPages, page === totalPages);
                            console.log(`[Progress] Sauvegardé jusqu'à la page ${page}/${totalPages}`);
                        }
                    }
                } catch (pageError) {
                    console.error(`[LoadPage] Erreur page ${page}:`, pageError);
                    // En cas d'erreur, sauvegarder la progression actuelle
                    await saveVictimsToCache(cacheKey, allVictims, {
                        ...firstPage.meta,
                        timestamp: Date.now(),
                        total: allVictims.length,
                        page: 1,
                        limit: 20,
                        totalPages
                    });
                    await saveProgress(progressKey, page - 1, totalPages, false);
                    console.log(`[Progress] Sauvegarde d'urgence à la page ${page - 1}`);
                    throw pageError;
                }
            }

            // Marquer comme terminé
            await saveProgress(progressKey, totalPages, totalPages, true);
            console.log(`[LoadAllPages] Chargement terminé: ${allVictims.length} victimes`);

            // Effacer le message de chargement incomplet
            setIncompleteLoadingMessage("");

        } catch (error) {
            console.error('[LoadAllPagesWithResume] Erreur:', error);
            setLoading(false);
        } finally {
            setLoadingProgress({ current: 0, total: 1 });
            setBackgroundLoading(false);
        }
    };

    const buildQueryParams = useCallback(() => {
        const params: Record<string, string> = {
            page: meta.page.toString(),
            limit: meta.limit.toString(),
        };

        if (searchTerm) params.nom = searchTerm;
        if (agentReparation && agentReparation.trim().length > 0) params.agentReparation = agentReparation.trim();
        if (effectiveMention) params.mention = effectiveMention;

        // Build filters from rules
        filterRules.forEach((rule) => {
            if (rule.value) params[rule.field] = rule.value;
        });
        if (victimTypeFilter === 'vdj') params.categorie = VDJ_MENTION_VALUE;

        return new URLSearchParams(params).toString();
    }, [meta.page, meta.limit, searchTerm, filterRules, agentReparation, photoNotNull, effectiveMention, victimTypeFilter]);

    const buildExportQueryParams = useCallback(() => {
        const params: Record<string, string> = {
            page: '1',
            limit: '10000',
        };

        if (searchTerm) params.nom = searchTerm;
        if (agentReparation && agentReparation.trim().length > 0) params.agentReparation = agentReparation.trim();
        if (effectiveMention) params.mention = effectiveMention;

        filterRules.forEach((rule) => {
            if (rule.value) params[rule.field] = rule.value;
        });
        if (victimTypeFilter === 'vdj') params.categorie = VDJ_MENTION_VALUE;

        return new URLSearchParams(params).toString();
    }, [searchTerm, filterRules, agentReparation, photoNotNull, effectiveMention, victimTypeFilter]);

    useEffect(() => {
        setMeta(prev => ({ ...prev, page: 1 }));
    }, [agentReparation, photoNotNull, victimTypeFilter, mention, signedContractsOnly]);

    const handleExportExcel = useCallback(async () => {
        setExporting(true);
        try {
            const cached = await getVictimsFromCache('all-victims-cache');
            let rows: any[] = [];

            if (Array.isArray(cached?.data) && cached.data.length > 0) {
                rows = applyLocalFilters(cached.data);
            } else {
                if (!fetchCtx?.fetcher || !isOnline()) {
                    await Swal.fire({
                        icon: 'warning',
                        title: 'Export indisponible',
                        text: 'Aucune donnée en cache disponible pour exporter cette liste.',
                        confirmButtonColor: '#901c67'
                    });
                    return;
                }

                const queryParams = buildExportQueryParams();
                const endpoint = photoNotNull
                    ? '/victime/paginate/photo-not-null'
                    : agentReparation
                        ? '/victime/agent-reparation'
                        : '/victime/paginate/filtered';
                const response = await fetchCtx.fetcher(`${endpoint}?${queryParams}`);
                rows = Array.isArray(response?.data) ? applyLocalFilters(response.data) : [];
            }

            if (rows.length === 0) {
                await Swal.fire({
                    icon: 'info',
                    title: 'Aucune donnée',
                    text: 'Aucune victime à exporter avec ces filtres.',
                    confirmButtonColor: '#901c67'
                });
                return;
            }

            const exportData = rows.map((v: any, idx: number) => ({
                'N°': idx + 1,
                'ID': v?.id ?? '',
                'Référence': v?.reference ?? '',
                'Nom': v?.nom ?? '',
                'Prénom': v?.prenom ?? '',
                'Sexe': v?.sexe ?? '',
                'Âge': v?.age ?? '',
                'Catégorie': v?.categorie ?? '',
                'Province': v?.province ?? '',
                'Territoire': v?.territoire ?? '',
                'Commune': v?.commune ?? '',
                'Statut': v?.status ?? '',
                'Dossier': v?.dossier ?? '',
                'Préjudice final': v?.prejudiceFinal ?? '',
                'Programme': v?.programme ?? '',
                'Type de violation': v?.typeViolation ?? '',
                'Date incident': v?.dateIncident ?? '',
                'Indemnisation': v?.indemnisation ?? '',
            }));

            const ws = XLSX.utils.json_to_sheet(exportData);
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'Victimes');

            const date = new Date();
            const pad = (n: number) => String(n).padStart(2, '0');
            const typeLabel = victimTypeExportLabels[victimTypeFilter];
            const fileName = `victimes_${typeLabel}_${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}.xlsx`;
            XLSX.writeFile(wb, fileName);
        } catch (e) {
            await Swal.fire({
                icon: 'error',
                title: 'Export échoué',
                text: 'Impossible de générer le fichier Excel.',
                confirmButtonColor: '#901c67'
            });
        } finally {
            setExporting(false);
        }
    }, [agentReparation, applyLocalFilters, buildExportQueryParams, fetchCtx?.fetcher, photoNotNull, victimTypeFilter]);

    // Function to check if a specific victim has an evaluation and view it
    const handleViewEvaluation = async (victim: any) => {
        if (!fetchCtx?.fetcher) return;

        try {
            const evalData = await fetchCtx.fetcher(`/evaluations-medicales?victimeId=${victim.id}`);
            const hasEvaluation = Array.isArray(evalData)
                ? evalData.length > 0
                : evalData && Object.keys(evalData).length > 0;

            if (hasEvaluation) {
                setSelectedVictimForView(victim);
                setShowViewEvaluationModal(true);
            } else {
                Swal.fire({
                    icon: 'info',
                    title: 'Aucune évaluation',
                    text: 'Aucune évaluation médicale trouvée pour cette victime.',
                });
            }
        } catch (error) {
            console.log('Erreur lors de la vérification de l\'évaluation:', error);
            Swal.fire({
                icon: 'error',
                title: 'Erreur',
                text: 'Impossible de vérifier l\'évaluation de cette victime.',
            });
        }
    };

    const fetchVictims = useCallback(async () => {
        if (!fetchCtx?.fetcher) return;

        setLoading(true);
        setError("");
        const isOffline = !isOnline();
        setIsOffline(isOffline);

        const cacheKey = 'all-victims-cache';

        // Afficher d'abord la copie locale, même si le navigateur pense être en ligne.
        // navigator.onLine ne garantit pas que l'API soit joignable (Wi-Fi sans Internet,
        // portail captif, serveur indisponible). La requête réseau pourra ensuite actualiser
        // la liste sans rendre les données déjà synchronisées inaccessibles.
        if (!signedContractsOnly) {
            const cachedResult = await getVictimsFromCache(cacheKey);
            if (cachedResult?.data?.length) {
                const filteredData = applyLocalFilters(cachedResult.data);
                const totalItems = filteredData.length;
                const totalPages = Math.max(1, Math.ceil(totalItems / meta.limit));
                const currentPage = Math.min(meta.page, totalPages);
                const start = (currentPage - 1) * meta.limit;
                const end = start + meta.limit;

                setVictims(filteredData.slice(start, end));
                setMeta(prev => ({
                    ...prev,
                    page: currentPage,
                    total: totalItems,
                    totalPages,
                    hasNextPage: end < totalItems,
                    hasPreviousPage: currentPage > 1,
                }));
                setUsingCache(true);
                setError("");
                setLoading(false);
            }
        }

        if (signedContractsOnly) {
            try {
                const cachedResult = await getVictimsFromCache(cacheKey).catch(() => null);
                const cachedRows = Array.isArray(cachedResult?.data) ? cachedResult.data : [];
                const cacheById = new Map<string, any>(
                    cachedRows
                        .filter((victim: any) => victim?.id !== undefined && victim?.id !== null)
                        .map((victim: any) => [String(victim.id), victim])
                );

                let signedVictims: any[] = [];
                const selectedContractMention = getSignedContractMention(effectiveMention);
                const serverFilters = buildContractFilters(filterRules);
                const canUseContractServerPagination = Boolean(
                    selectedContractMention &&
                    !searchTerm &&
                    serverFilters
                );
                const shouldUseMpuConsentements = selectedContractMention === 'MPU';

                const mapContractsToVictims = (contractRows: any[], endpointMention = '') => {
                    const seen = new Set<string>();

                    return contractRows.reduce((acc: any[], item: any) => {
                        const victimId = getContractVictimId(item);
                        if (victimId === null) return acc;

                        const victimKey = String(victimId);
                        if (seen.has(victimKey)) return acc;
                        seen.add(victimKey);

                        const victimFromContract = getVictimFromContractItem(item);
                        const cachedVictim = cacheById.get(victimKey);
                        const mergedVictim = {
                            ...victimFromContract,
                            ...cachedVictim,
                            id: cachedVictim?.id ?? victimFromContract?.id ?? victimId,
                            mention: cachedVictim?.mention ?? victimFromContract?.mention ?? endpointMention,
                            contratId: item?.id ?? victimFromContract?.contratId,
                            contratSigne: true,
                        };

                        acc.push(mergedVictim);
                        return acc;
                    }, []);
                };

                const mapConsentementsMpuToVictims = (consentementRows: any[]) => {
                    const seen = new Set<string>();

                    return consentementRows.reduce((acc: any[], item: any) => {
                        const victimId = getContractVictimId(item);
                        if (victimId === null) return acc;

                        const victimKey = String(victimId);
                        if (seen.has(victimKey)) return acc;
                        seen.add(victimKey);

                        const victimFromConsentement = getVictimFromContractItem(item);
                        const cachedVictim = cacheById.get(victimKey);
                        acc.push({
                            ...victimFromConsentement,
                            ...cachedVictim,
                            id: cachedVictim?.id ?? victimFromConsentement?.id ?? victimId,
                            mention: 'MPU',
                            consentementMpuId: item?.id,
                            acteConsentementSigne: true,
                            contratSigne: true,
                        });
                        return acc;
                    }, []);
                };

                const loadAllSignedConsentementsMpu = async () => {
                    const rows: any[] = [];
                    const limit = 100;
                    let page = 1;
                    let hasNextPage = true;

                    while (hasNextPage) {
                        const payload = await fetchCtx.fetcher(`/consentements-mpu/victimes-signees?page=${page}&limit=${limit}`);
                        rows.push(...normalizeApiList(payload));

                        const metaPayload = payload?.meta;
                        hasNextPage = Boolean(metaPayload?.hasNextPage);
                        if (!metaPayload && normalizeApiList(payload).length < limit) hasNextPage = false;
                        page += 1;
                    }

                    return rows;
                };

                const loadAllContractsForMention = async (contractMention: string) => {
                    const rows: any[] = [];
                    const limit = 100;
                    let page = 1;
                    let hasNextPage = true;

                    while (hasNextPage) {
                        const endpoint = `${getSignedContractsEndpoint(contractMention)}?${buildContractQuery(page, limit)}`;
                        const payload = await fetchCtx.fetcher(endpoint);
                        rows.push(...normalizeApiList(payload));

                        const metaPayload = payload?.meta;
                        hasNextPage = Boolean(metaPayload?.hasNextPage);
                        if (!metaPayload && normalizeApiList(payload).length < limit) hasNextPage = false;
                        page += 1;
                    }

                    return rows;
                };

                if (isOffline) {
                    signedVictims = cachedRows
                        .filter((victim: any) => hasSignedContract(victim, signedContractVictimIds))
                        .map((victim: any) => ({ ...victim, contratSigne: true }));
                } else if (shouldUseMpuConsentements && !searchTerm && filterRules.length === 0) {
                    const payload = await fetchCtx.fetcher(`/consentements-mpu/victimes-signees?page=${meta.page}&limit=${meta.limit}`);
                    const pageData = mapConsentementsMpuToVictims(normalizeApiList(payload));
                    const metaPayload = payload?.meta;
                    const totalItems = Number(metaPayload?.total ?? pageData.length);
                    const totalPages = Number(metaPayload?.totalPages ?? Math.max(1, Math.ceil(totalItems / meta.limit)));
                    const currentPage = Number(metaPayload?.page ?? meta.page);

                    setVictims(pageData);
                    setMeta(prev => ({
                        ...prev,
                        page: Number.isFinite(currentPage) && currentPage > 0 ? currentPage : prev.page,
                        total: Number.isFinite(totalItems) ? totalItems : pageData.length,
                        totalPages: Number.isFinite(totalPages) ? totalPages : Math.max(1, Math.ceil(pageData.length / meta.limit)),
                        hasNextPage: Boolean(metaPayload?.hasNextPage),
                        hasPreviousPage: Boolean(metaPayload?.hasPreviousPage),
                    }));
                    setUsingCache(false);
                    setLoading(false);
                    return;
                } else if (shouldUseMpuConsentements) {
                    const consentementRows = searchTerm.trim()
                        ? normalizeApiList(await fetchCtx.fetcher(`/consentements-mpu/victimes-signees/recherche?nom=${encodeURIComponent(searchTerm.trim())}`))
                        : await loadAllSignedConsentementsMpu();
                    signedVictims = mapConsentementsMpuToVictims(consentementRows);
                } else if (canUseContractServerPagination && serverFilters) {
                    const query = buildContractQuery(meta.page, meta.limit, serverFilters);
                    const endpoint = `${getSignedContractsEndpoint(selectedContractMention)}?${query}`;
                    const contratsPayload = await fetchCtx.fetcher(endpoint);
                    const contractRows = normalizeApiList(contratsPayload);
                    const pageData = mapContractsToVictims(contractRows, selectedContractMention);
                    const metaPayload = contratsPayload?.meta;
                    const totalItems = Number(metaPayload?.total ?? pageData.length);
                    const totalPages = Number(metaPayload?.totalPages ?? Math.max(1, Math.ceil(totalItems / meta.limit)));
                    const currentPage = Number(metaPayload?.page ?? meta.page);

                    setVictims(pageData);
                    setMeta(prev => ({
                        ...prev,
                        page: Number.isFinite(currentPage) && currentPage > 0 ? currentPage : prev.page,
                        total: Number.isFinite(totalItems) ? totalItems : pageData.length,
                        totalPages: Number.isFinite(totalPages) ? totalPages : Math.max(1, Math.ceil(pageData.length / meta.limit)),
                        hasNextPage: Boolean(metaPayload?.hasNextPage),
                        hasPreviousPage: Boolean(metaPayload?.hasPreviousPage),
                    }));
                    setUsingCache(false);
                    setLoading(false);
                    return;
                } else {
                    const mentionsToLoad = selectedContractMention
                        ? [selectedContractMention]
                        : [...SIGNED_CONTRACT_MENTIONS];
                    const contractsByMention = await Promise.all(
                        mentionsToLoad.map(async (contractMention) => ({
                            mention: contractMention,
                            rows: await loadAllContractsForMention(contractMention),
                        }))
                    );

                    signedVictims = contractsByMention.flatMap(({ mention: contractMention, rows }) => (
                        mapContractsToVictims(rows, contractMention)
                    ));
                }

                const filteredData = applyLocalFilters(signedVictims);
                const totalItems = filteredData.length;
                const totalPages = Math.max(1, Math.ceil(totalItems / meta.limit));
                const currentPage = Math.min(meta.page, totalPages);
                const start = (currentPage - 1) * meta.limit;
                const end = start + meta.limit;
                const pageData = filteredData.slice(start, end);

                setVictims(pageData);
                setMeta(prev => ({
                    ...prev,
                    page: currentPage,
                    total: totalItems,
                    totalPages,
                    hasNextPage: end < totalItems,
                    hasPreviousPage: currentPage > 1,
                }));
                setUsingCache(isOffline);
                setLoading(false);
                return;
            } catch (err) {
                console.error('Erreur lors du chargement des victimes avec contrat signé:', err);
                setError('Impossible de charger les victimes ayant signé un contrat.');
                setLoading(false);
                return;
            }
        }

        // Fonction pour afficher les données avec pagination
        // 1. Si on est hors ligne, on utilise uniquement le cache SANS SAUVEGARDER
        if (isOffline) {
            try {
                const cachedResult = await getVictimsFromCache(cacheKey);

                if (cachedResult?.data?.length) {
                    console.log(`[FetchVictims] Mode offline - ${cachedResult.data.length} victimes en cache`);

                    // Appliquer les filtres localement
                    const filteredData = applyLocalFilters(cachedResult.data);
                    console.log(`[FetchVictims] ${filteredData.length} victimes après filtrage local`);

                    const totalItems = filteredData.length;
                    const totalPages = Math.max(1, Math.ceil(totalItems / meta.limit));
                    const currentPage = Math.min(meta.page, totalPages);

                    // Mettre à jour la page courante si nécessaire
                    if (currentPage !== meta.page) {
                        setMeta(prev => ({ ...prev, page: currentPage }));
                    }

                    // Calculer les données de la page courante
                    const start = (currentPage - 1) * meta.limit;
                    const end = start + meta.limit;
                    const pageData = filteredData.slice(start, end);

                    setVictims(pageData);
                    setMeta(prev => ({
                        ...prev,
                        total: totalItems,
                        totalPages: totalPages,
                        hasNextPage: end < totalItems,
                        hasPreviousPage: currentPage > 1
                    }));
                    setUsingCache(true);
                } else {
                    setError('Pas de connexion Internet et aucune donnée en cache disponible');
                }
            } catch (error) {
                console.error('Erreur lors de la lecture du cache:', error);
                setError('Erreur lors de la lecture des données en cache');
            } finally {
                setLoading(false);
            }
            return;
        }

        // 2. Si on est en ligne, on utilise l'API
        try {
            const queryParams = buildQueryParams();
            const endpoint = photoNotNull
                ? '/victime/paginate/photo-not-null'
                : agentReparation
                    ? '/victime/agent-reparation'
                    : '/victime/paginate/filtered';
            const response = await fetchCtx.fetcher(`${endpoint}?${queryParams}`);

            if (response?.data) {
                // En mode en ligne, on affiche directement les données de l'API
                setVictims(response.data);
                setMeta({
                    ...response.meta,
                    page: response.meta?.page || 1,
                    limit: response.meta?.limit || 20,
                    total: response.meta?.total || response.data.length,
                    totalPages: response.meta?.totalPages || 1,
                    hasNextPage: response.meta?.page < response.meta?.totalPages,
                    hasPreviousPage: response.meta?.page > 1
                });
                setUsingCache(false);
                setLoading(false);
                return;
            }

            console.warn('[FetchVictims] Réponse API vide ou invalide:', response);
            const cachedResult = await getVictimsFromCache(cacheKey);
            if (cachedResult?.data?.length) {
                const filteredData = applyLocalFilters(cachedResult.data);
                const totalItems = filteredData.length;
                const totalPages = Math.max(1, Math.ceil(totalItems / meta.limit));
                const currentPage = Math.min(meta.page, totalPages);
                const start = (currentPage - 1) * meta.limit;
                const end = start + meta.limit;
                const pageData = filteredData.slice(start, end);

                setVictims(pageData);
                setMeta(prev => ({
                    ...prev,
                    page: currentPage,
                    total: totalItems,
                    totalPages,
                    hasNextPage: end < totalItems,
                    hasPreviousPage: currentPage > 1
                }));
                setUsingCache(true);
                setError("");
            } else {
                setVictims([]);
                setMeta(prev => ({
                    ...prev,
                    total: 0,
                    totalPages: 0,
                    hasNextPage: false,
                    hasPreviousPage: false
                }));
                setError('Aucune donnée reçue du serveur. Vérifiez la connexion ou rechargez le cache depuis Paramètres.');
            }
            setLoading(false);
        } catch (err: any) {
            console.error('Erreur lors du chargement des données:', err);

            // En cas d'erreur, essayer d'afficher les données en cache
            try {
                const cachedResult = await getVictimsFromCache(cacheKey);
                if (cachedResult?.data?.length) {
                    const filteredData = applyLocalFilters(cachedResult.data);
                    const totalItems = filteredData.length;
                    const totalPages = Math.max(1, Math.ceil(totalItems / meta.limit));
                    const currentPage = Math.min(meta.page, totalPages);

                    const start = (currentPage - 1) * meta.limit;
                    const end = start + meta.limit;
                    const pageData = filteredData.slice(start, end);

                    setVictims(pageData);
                    setMeta(prev => ({
                        ...prev,
                        total: totalItems,
                        totalPages: totalPages,
                        hasNextPage: end < totalItems,
                        hasPreviousPage: currentPage > 1
                    }));
                    setUsingCache(true);
                    // On considère que l'affichage via le cache est un succès :
                    // ne pas laisser l'application en état d'erreur ou de chargement.
                    setError("");
                    setLoading(false);
                    return;
                }
            } catch (cacheError) {
                console.error('Erreur lors de la récupération du cache:', cacheError);
            }

            setError('Impossible de charger les données. Vérifiez votre connexion Internet.');
            setLoading(false);
        }
    }, [buildQueryParams, fetchCtx?.fetcher, meta.page, meta.limit, filters, searchTerm, applyLocalFilters, signedContractsOnly, effectiveMention, victimTypeFilter, signedContractVictimIds]);

    useEffect(() => {
        const debounceTimeout = setTimeout(() => {
            fetchVictims();
        }, 300);

        return () => clearTimeout(debounceTimeout);
    }, [fetchVictims]);

    // Chargement initial des données - s'exécute UNE SEULE FOIS au montage
    useEffect(() => {
        let isMounted = true;

        const initializeData = async () => {
            if (isMounted && !signedContractsOnly) {
                await loadAllPages();
            }
        };

        initializeData();

        return () => {
            isMounted = false;
        };
    }, [signedContractsOnly]);

    // Écouter les changements de connexion
    useEffect(() => {
        const handleOnline = async () => {
            setIsOffline(false);
            console.log('[Connection] Retour en ligne détecté');

            // Vérifier si la synchronisation est déjà terminée
            const progress = await getProgress('victims-load-progress');
            if (!progress?.completed) {
                console.log('[Connection] Reprise de la synchronisation...');
                // Déclencher un rechargement en rechargeant les données
                fetchVictims();
            } else {
                console.log('[Connection] Synchronisation déjà terminée - pas de rechargement');
            }
        };
        const handleOffline = () => {
            setIsOffline(true);
            console.log('[Connection] Mode hors ligne activé');
        };

        window.addEventListener('online', handleOnline);
        window.addEventListener('offline', handleOffline);

        return () => {
            window.removeEventListener('online', handleOnline);
            window.removeEventListener('offline', handleOffline);
        };
    }, [fetchVictims]);

    const addFilterRule = useCallback(() => {
        const newRule: FilterRule = {
            id: Date.now().toString(),
            field: 'nom',
            operator: 'contains',
            value: '',
            label: ''
        };
        setFilterRules(prev => [...prev, newRule]);
    }, []);

    const updateFilterRule = useCallback((id: string, updates: Partial<FilterRule>) => {
        setFilterRules(rules => rules.map(rule =>
            rule.id === id ? { ...rule, ...updates } : rule
        ));
        setMeta(prev => ({ ...prev, page: 1 }));
    }, []);

    const removeFilterRule = useCallback((id: string) => {
        setFilterRules(rules => rules.filter(rule => rule.id !== id));
        setMeta(prev => ({ ...prev, page: 1 }));
    }, []);

    const clearAllFilters = useCallback(() => {
        setFilterRules([]);
        setSearchTerm("");
        setMeta(prev => ({ ...prev, page: 1 }));
    }, []);

    const handleNextPage = useCallback(() => {
        if (meta.hasNextPage) {
            setMeta((prev) => ({ ...prev, page: prev.page + 1 }));
        }
    }, [meta.hasNextPage]);

    const handlePreviousPage = useCallback(() => {
        if (meta.hasPreviousPage) {
            setMeta((prev) => ({ ...prev, page: prev.page - 1 }));
        }
    }, [meta.hasPreviousPage]);



    const getStatusBadgeStyle = useCallback((status: string) => {
        switch (status?.toLowerCase()) {
            case 'confirmé':
                return 'bg-green-50 text-green-700 border-green-200';
            case 'admis à la luc':
            case 'admis a la luc':
                return 'bg-green-50 text-green-700 border-green-200';
            case 'non confirmé':
                return 'bg-orange-50 text-orange-700 border-orange-200';
            case 'en traitement':
                return 'bg-blue-50 text-blue-700 border-blue-200';
            case 'décédé':
                return 'bg-gray-50 text-gray-700 border-gray-200';
            case 'a evaluer':
                return 'bg-purple-50 text-purple-700 border-purple-200';
            case 'evalué':
            case 'évalué':
                return 'bg-teal-50 text-teal-700 border-teal-200';
            case 'contrôlé':
            case 'controle':
                return 'bg-indigo-50 text-indigo-700 border-indigo-200';
            default:
                return 'bg-red-50 text-red-700 border-red-200';
        }
    }, []);

    return (
        <>
            {/* Barre de progression en arrière-plan */}
            {backgroundLoading && loadingProgress.current > 0 && loadingProgress.total > 0 && (
                <div className="  left-0 right-0 z-50 bg-white shadow-md border-b border-gray-200">
                    <div className="px-6 py-3">
                        <div className="flex items-center justify-between mb-2">
                            <div className="flex items-center gap-3">
                                <div className="animate-spin rounded-full h-5 w-5 border-2 border-primary-500 border-t-transparent"></div>
                                <span className="text-sm font-medium text-gray-700">
                                    Synchronisation des données en cours...
                                </span>
                            </div>
                            <div className="flex items-center gap-3">
                                <span className="text-sm text-gray-600">
                                    {loadingProgress.current} / {loadingProgress.total} pages
                                </span>
                                <span className="text-xs font-medium text-primary-600">
                                    {Math.round((loadingProgress.current / loadingProgress.total) * 100)}%
                                </span>
                            </div>
                        </div>
                        <div className="w-full h-2 bg-gray-200 rounded-full overflow-hidden">
                            <div
                                className="h-full bg-gradient-to-r from-primary-500 to-primary-600 transition-all duration-300 ease-out"
                                style={{
                                    width: `${Math.round((loadingProgress.current / loadingProgress.total) * 100)}%`
                                }}
                            ></div>
                        </div>
                    </div>
                </div>
            )}

            <div className="min-h-screen bg-gray-50">
                <div className="w-full mx-auto p-6" style={{ marginTop: backgroundLoading ? '0px' : '0' }}>
                    {/* Header */}
                    <div className="mb-8">
                        <div className="flex items-center justify-between">
                            <div>
                                <h1 className="text-2xl font-bold text-gray-900 mb-2">Liste des Victimes</h1>
                                <p className="text-gray-600">Gérez et consultez les informations des victimes enregistrées</p>
                            </div>

                            {/* Indicateur de statut */}
                            {(isOffline || usingCache) && showOfflineIndicator && (
                                <div className={`flex items-center gap-3 px-4 py-2 rounded-lg border ${isOffline
                                    ? 'bg-orange-50 text-orange-800 border-orange-200'
                                    : 'bg-blue-50 text-blue-800 border-blue-200'
                                    }`}>
                                    {isOffline ? (
                                        <>
                                            <WifiOff size={18} />
                                            <span className="text-sm font-medium">Mode Hors Ligne</span>
                                        </>
                                    ) : (
                                        <>
                                            <Wifi size={18} />
                                            <span className="text-sm font-medium">Données en cache</span>
                                        </>
                                    )}
                                    <button
                                        onClick={() => setShowOfflineIndicator(false)}
                                        className="ml-2 p-1 hover:bg-white/50 rounded transition-colors"
                                        title="Fermer"
                                    >
                                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                        </svg>
                                    </button>
                                </div>
                            )}

                            {/* Notification discrète si l'indicateur est fermé */}
                            {(isOffline || usingCache) && !showOfflineIndicator && (
                                <div className="fixed bottom-4 right-4 z-50">
                                    <button
                                        onClick={() => setShowOfflineIndicator(true)}
                                        className={`flex items-center gap-2 px-3 py-2 rounded-full shadow-lg border ${isOffline
                                            ? 'bg-orange-100 text-orange-800 border-orange-300'
                                            : 'bg-blue-100 text-blue-800 border-blue-300'
                                            } hover:scale-105 transition-transform`}
                                        title={isOffline ? "Mode Hors Ligne" : "Données en cache"}
                                    >
                                        {isOffline ? <WifiOff size={16} /> : <Wifi size={16} />}
                                    </button>
                                </div>
                            )}

                            {/* Message de chargement incomplet */}
                            {incompleteLoadingMessage && (
                                <div className="mb-4 p-4 bg-yellow-50 border-l-4 border-yellow-400 text-yellow-800">
                                    <div className="flex items-start gap-3">
                                        <AlertCircle className="flex-shrink-0 mt-0.5" size={20} />
                                        <div className="flex-1">
                                            <p className="font-medium">Chargement incomplet</p>
                                            <p className="text-sm mt-1">{incompleteLoadingMessage}</p>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Search and Filter Controls */}
                    <div className="bg-white border border-gray-200 mb-6">
                        <div className="p-6">
                            {/* Search Bar */}
                            <div className="flex gap-4 mb-4">
                                <div className="flex-1 relative">
                                    <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" size={20} />
                                    <input
                                        type="text"
                                        placeholder="Rechercher par nom, dossier, ou référence..."
                                        value={searchTerm}
                                        onChange={(e) => setSearchTerm(e.target.value)}
                                        className="w-full pl-10 pr-4 py-3 border border-gray-300 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                                    />
                                </div>
                                <button
                                    onClick={() => setShowFilterBuilder(!showFilterBuilder)}
                                    className={`px-6 py-3 border flex items-center gap-2 font-medium transition-colors ${showFilterBuilder
                                        ? 'bg-blue-50 border-blue-300 text-blue-700'
                                        : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
                                        }`}
                                >
                                    <Filter size={20} />
                                    Filtres avancés
                                    {filterRules.length > 0 && (
                                        <span className="bg-blue-100 text-blue-800 text-xs px-2 py-1 font-semibold">
                                            {filterRules.length}
                                        </span>
                                    )}
                                </button>
                            </div>

                            <div className="flex flex-col gap-3 mb-4 lg:flex-row lg:items-center lg:justify-between">
                                <div className="flex flex-wrap gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setVictimTypeFilter('all')}
                                        className={`px-3 py-2 border text-sm font-medium transition-colors ${victimTypeFilter === 'all'
                                            ? 'bg-blue-50 border-blue-300 text-blue-700'
                                            : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
                                            }`}
                                    >
                                        <Users size={16} className="inline-block mr-2" />
                                        Tous
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setVictimTypeFilter('luc')}
                                        className={`px-3 py-2 border text-sm font-medium transition-colors ${victimTypeFilter === 'luc'
                                            ? 'bg-blue-50 border-blue-300 text-blue-700'
                                            : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
                                            }`}
                                    >
                                        <BadgeCheck size={16} className="inline-block mr-2" />
                                        LUC
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setVictimTypeFilter('mpu')}
                                        className={`px-3 py-2 border text-sm font-medium transition-colors ${victimTypeFilter === 'mpu'
                                            ? 'bg-blue-50 border-blue-300 text-blue-700'
                                            : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
                                            }`}
                                    >
                                        <AlertCircle size={16} className="inline-block mr-2" />
                                        MPU
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setVictimTypeFilter('pecmu')}
                                        className={`px-3 py-2 border text-sm font-medium transition-colors ${victimTypeFilter === 'pecmu'
                                            ? 'bg-blue-50 border-blue-300 text-blue-700'
                                            : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
                                            }`}
                                    >
                                        <Stethoscope size={16} className="inline-block mr-2" />
                                        PECMU
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setVictimTypeFilter('vdj')}
                                        className={`px-3 py-2 border text-sm font-medium transition-colors ${victimTypeFilter === 'vdj'
                                            ? 'bg-blue-50 border-blue-300 text-blue-700'
                                            : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
                                            }`}
                                        title="Victimes détenant des décisions de justice définitives"
                                    >
                                        VDJ
                                    </button>
                                </div>

                                <button
                                    type="button"
                                    onClick={handleExportExcel}
                                    disabled={exporting || loading}
                                    className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-green-600 text-white text-sm font-medium hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                                    title={`Exporter la liste: ${victimTypeDisplayLabels[victimTypeFilter]}`}
                                >
                                    <Download size={16} />
                                    {exporting ? 'Export...' : `Exporter ${victimTypeDisplayLabels[victimTypeFilter]}`}
                                </button>
                            </div>

                            {/* Filter Builder */}
                            {showFilterBuilder && (
                                <div className="border-t border-gray-200 pt-4">
                                    <div className="flex items-center justify-between mb-4">
                                        <h3 className="text-sm font-semibold text-gray-900">Constructeur de filtres</h3>
                                        <div className="flex gap-2">
                                            <button
                                                onClick={addFilterRule}
                                                className="px-3 py-1 bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 transition-colors flex items-center gap-1"
                                            >
                                                <Plus size={16} />
                                                Ajouter un filtre
                                            </button>
                                            {filterRules.length > 0 && (
                                                <button
                                                    onClick={clearAllFilters}
                                                    className="px-3 py-1 bg-gray-100 text-gray-700 text-sm font-medium hover:bg-gray-200 transition-colors"
                                                >
                                                    Effacer tout
                                                </button>
                                            )}
                                        </div>
                                    </div>

                                    {filterRules.length === 0 && (
                                        <div className="text-center py-8 text-gray-500">
                                            <Filter size={48} className="mx-auto mb-2 text-gray-300" />
                                            <p>Aucun filtre configuré</p>
                                            <p className="text-sm">Cliquez sur "Ajouter un filtre" pour commencer</p>
                                        </div>
                                    )}

                                    <div className="space-y-3">
                                        {filterRules.map((rule, index) => {
                                            const field = updatedFilterFields.find(f => f.key === rule.field);
                                            const availableOperators = operators.filter(op =>
                                                op.types.includes(field?.type || 'text')
                                            );

                                            return (
                                                <div key={rule.id} className="flex items-center gap-3 p-3 bg-gray-50 border border-gray-200">
                                                    {index > 0 && (
                                                        <span className="text-sm font-medium text-gray-500 px-2">ET</span>
                                                    )}

                                                    <select
                                                        value={rule.field}
                                                        onChange={(e) => updateFilterRule(rule.id, {
                                                            field: e.target.value,
                                                            operator: operators.find(op => op.types.includes(
                                                                updatedFilterFields.find(f => f.key === e.target.value)?.type || 'text'
                                                            ))?.key || 'equals'
                                                        })}
                                                        className="px-3 py-2 border border-gray-300 bg-white focus:outline-none focus:border-blue-500"
                                                    >
                                                        {updatedFilterFields.map((field) => (
                                                            <option key={field.key} value={field.key}>
                                                                {field.label}
                                                            </option>
                                                        ))}
                                                    </select>

                                                    <select
                                                        value={rule.operator}
                                                        onChange={(e) => updateFilterRule(rule.id, { operator: e.target.value })}
                                                        className="px-3 py-2 border border-gray-300 bg-white focus:outline-none focus:border-blue-500"
                                                    >
                                                        {availableOperators.map(op => (
                                                            <option key={op.key} value={op.key}>
                                                                {op.label}
                                                            </option>
                                                        ))}
                                                    </select>

                                                    {field?.type === 'select' ? (
                                                        <select
                                                            value={rule.value}
                                                            onChange={(e) => updateFilterRule(rule.id, { value: e.target.value })}
                                                            className="px-3 py-2 border border-gray-300 bg-white focus:outline-none focus:border-blue-500 min-w-48"
                                                        >
                                                            <option value="">Sélectionner...</option>
                                                            {field.options?.map(option => (
                                                                <option key={option} value={option}>
                                                                    {option}
                                                                </option>
                                                            ))}
                                                        </select>
                                                    ) : (
                                                        <input
                                                            type={field?.type === 'number' ? 'number' : field?.type === 'date' ? 'date' : 'text'}
                                                            value={rule.value}
                                                            onChange={(e) => updateFilterRule(rule.id, { value: e.target.value })}
                                                            placeholder="Valeur..."
                                                            className="px-3 py-2 border border-gray-300 bg-white focus:outline-none focus:border-blue-500 min-w-48"
                                                        />
                                                    )}

                                                    <button
                                                        onClick={() => removeFilterRule(rule.id)}
                                                        className="p-2 text-red-500 hover:bg-red-50 transition-colors"
                                                        title="Supprimer ce filtre"
                                                    >
                                                        <X size={16} />
                                                    </button>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            {/* Active Filters Summary */}
                            {(filterRules.length > 0 || searchTerm) && (
                                <div className="flex items-center gap-2 mt-4 pt-4 border-t border-gray-200">
                                    <span className="text-sm font-medium text-gray-700">Filtres actifs:</span>
                                    <span className="text-sm text-gray-600">({meta.total} résultat{meta.total > 1 ? 's' : ''})</span>
                                    {searchTerm && (
                                        <span className="px-2 py-1 bg-blue-100 text-blue-800 text-xs border border-blue-200">
                                            Recherche: "{searchTerm}"
                                        </span>
                                    )}
                                    {filterRules.map(rule => {
                                        const field = updatedFilterFields.find(f => f.key === rule.field);
                                        const operator = operators.find(op => op.key === rule.operator);
                                        return (
                                            <span key={rule.id} className="px-2 py-1 bg-gray-100 text-gray-800 text-xs border border-gray-200">
                                                {field?.label} {operator?.label.toLowerCase()} "{rule.value}"
                                            </span>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Bulk Actions */}
                    {victims.length > 0 && (filterRules.length > 0 || searchTerm) && (
                        <div className="bg-white border border-gray-200 p-4 mb-6">
                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-3">
                                    <Users className="text-blue-600" size={20} />
                                    <span className="font-medium text-gray-900">
                                        {meta.total} victime{meta.total > 1 ? 's' : ''} trouvée{meta.total > 1 ? 's' : ''}
                                    </span>
                                </div>
                                {/* <button
                                    onClick={handleClassify}
                                    disabled={isConfirming}
                                    className="px-4 py-2 bg-blue-600 text-white font-medium hover:bg-blue-700 disabled:opacity-50 transition-colors flex items-center gap-2"
                                >
                                    <Check size={16} />
                                    {isConfirming ? 'Confirmation...' : 'Confirmer toutes les victimes'}
                                </button> */}
                            </div>
                        </div>
                    )}

                    {/* Results Table */}
                    <div className="bg-white border border-gray-200 overflow-hidden">
                        <div className="overflow-x-auto">
                            <table className="min-w-full divide-y divide-gray-200">
                                <thead className="bg-gray-50">
                                    <tr>
                                        <th className="px-6 py-4 text-left text-xs font-semibold text-gray-900 uppercase tracking-wider">N°</th>
                                        <th className="px-6 py-4 text-left text-xs font-semibold text-gray-900 uppercase tracking-wider">Nom complet</th>
                                        <th className="px-6 py-4 text-left text-xs font-semibold text-gray-900 uppercase tracking-wider">Province</th>
                                        <th className="px-6 py-4 text-left text-xs font-semibold text-gray-900 uppercase tracking-wider">Sexe</th>
                                        <th className="px-6 py-4 text-left text-xs font-semibold text-gray-900 uppercase tracking-wider">Statut</th>
                                        <th className="px-6 py-4 text-left text-xs font-semibold text-gray-900 uppercase tracking-wider">Progression</th>
                                        <th className="px-6 py-4 text-left text-xs font-semibold text-gray-900 uppercase tracking-wider">Actions</th>
                                    </tr>
                                </thead>
                                <tbody className="bg-white divide-y divide-gray-200">
                                    {loading && (
                                        <tr>
                                            <td colSpan={7} className="text-center py-12">
                                                <div className="flex flex-col items-center gap-2">
                                                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
                                                    <span className="text-gray-500">Chargement des données...</span>
                                                </div>
                                            </td>
                                        </tr>
                                    )}
                                    {error && (
                                        <tr>
                                            <td colSpan={7} className="text-center py-12">
                                                <div className="text-red-500">
                                                    <p className="font-medium">Erreur de chargement</p>
                                                    <p className="text-sm">{error}</p>
                                                </div>
                                            </td>
                                        </tr>
                                    )}
                                    {!loading && !error && victims.length === 0 && (
                                        <tr>
                                            <td colSpan={7} className="text-center py-12">
                                                <div className="text-gray-500">
                                                    <Users size={48} className="mx-auto mb-2 text-gray-300" />
                                                    <p className="font-medium">Aucune victime trouvée</p>
                                                    <p className="text-sm">Essayez de modifier vos critères de recherche</p>
                                                </div>
                                            </td>
                                        </tr>
                                    )}
                                    {!loading && !error && victims.map((victim, idx) => (
                                        <tr key={victim.id} className="hover:bg-gray-50 transition-colors">
                                            <td className="px-6 py-4 text-sm text-gray-900">
                                                {(meta.page - 1) * meta.limit + idx + 1}
                                            </td>
                                            <td className="px-6 py-4">
                                                <div className="font-medium text-gray-900">{victim.nom}</div>
                                                {victim.dossier && (
                                                    <div className="text-xs text-gray-500">Dossier: {victim.dossier}</div>
                                                )}
                                            </td>
                                            <td className="px-6 py-4 text-sm text-gray-900">{victim.province || '-'}</td>
                                            <td className="px-6 py-4 text-sm text-gray-900">
                                                <span className="px-2 py-1 text-xs font-medium bg-gray-100 text-gray-800 border border-gray-200">
                                                    {victim.sexe === "Homme" ? "M" : victim.sexe === "Femme" ? "F" : "-"}
                                                </span>
                                            </td>
                                            <td className="px-6 py-4">
                                                <span className={`inline-flex items-center px-2 py-1 text-xs font-medium border ${getStatusBadgeStyle(victim.status)}`}>
                                                    {(victim.status || '').toLowerCase() === 'admis à la luc' || (victim.status || '').toLowerCase() === 'admis a la luc' ? (
                                                        <BadgeCheck size={14} className="mr-1" />
                                                    ) : null}
                                                    {victim.status || "Non vérifié"}
                                                </span>
                                            </td>
                                            <td className="px-6 py-4 text-sm text-gray-400" aria-label="Progression affichée dans la fiche victime">
                                                -
                                            </td>
                                            <td className="px-6 py-4 text-left">
                                                <div className="flex items-center gap-2 justify-start">
                                                    <button
                                                        onClick={() => {
                                                            setVictimInitialTab('info');
                                                            setSelectedVictim(victim);
                                                            setShowVictimModal(true);
                                                        }}
                                                        className="inline-flex items-center gap-1 px-3 py-1 bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 transition-colors"
                                                        title="Voir les détails"
                                                    >
                                                        <Eye size={14} />
                                                        Détails
                                                    </button>
                                                    {(victim.status == 'A Evaluer' || victim.status?.toLowerCase() === 'evalué' || victim.status?.toLowerCase() === 'évalué' || victim.status?.toLowerCase() === 'contrôlé' || victim.status?.toLowerCase() === 'controle') ? (
                                                        <button
                                                            onClick={() => {
                                                                setSelectedVictimForEvaluation(victim);
                                                                setShowEvaluationModal(true);
                                                            }}
                                                            className="inline-flex items-center gap-1 px-3 py-1 bg-green-600 text-white text-sm font-medium hover:bg-green-700 transition-colors"
                                                            title="Évaluation médicale"
                                                        >
                                                            <Stethoscope size={14} />
                                                            Évaluer
                                                        </button>
                                                    ) : (
                                                        <span className="px-3 py-1 text-sm font-medium text-gray-400 select-none">-</span>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        {/* Pagination */}
                        {!loading && !error && victims.length > 0 && (
                            <div className="bg-gray-50 px-6 py-4 border-t border-gray-200">
                                <div className="flex items-center justify-between">
                                    <div className="text-sm text-gray-700">
                                        Affichage de {(meta.page - 1) * meta.limit + 1} à {Math.min(meta.page * meta.limit, meta.total)} sur {meta.total} résultats
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <button
                                            onClick={handlePreviousPage}
                                            disabled={!meta.hasPreviousPage}
                                            className="px-3 py-2 border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center gap-1"
                                        >
                                            <ChevronLeft size={16} />
                                            Précédent
                                        </button>
                                        <span className="px-3 py-2 text-sm font-medium text-gray-700">
                                            Page {meta.page} sur {meta.totalPages}
                                        </span>
                                        <button
                                            onClick={handleNextPage}
                                            disabled={!meta.hasNextPage}
                                            className="px-3 py-2 border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center gap-1"
                                        >
                                            Suivant
                                            <ChevronRight size={16} />
                                        </button>
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* Modal détail victime */}
            {showVictimModal && selectedVictim && (
                <VictimDetailModal
                    key={selectedVictim.id}
                    victim={selectedVictim}
                    initialTab={victimInitialTab}
                    mention={effectiveMention}
                    onClose={() => setShowVictimModal(false)}
                    onVictimUpdate={(updatedVictim) => {
                        setVictims((prevVictims) => prevVictims.map(v => v.id === updatedVictim.id ? updatedVictim : v));
                    }}
                    onDeletePhoto={handleDeletePhoto}
                    onViewEvaluation={handleViewEvaluation}
                />
            )}

            {/* Modal évaluation médicale */}
            {showEvaluationModal && selectedVictimForEvaluation && (
                <EvaluationModal
                    victim={selectedVictimForEvaluation}
                    onClose={() => {
                        setShowEvaluationModal(false);
                        setSelectedVictimForEvaluation(null);
                    }}
                />
            )}

            {/* Modal visualisation évaluation */}
            {showViewEvaluationModal && selectedVictimForView && (
                <ViewEvaluationModal
                    victim={selectedVictimForView}
                    onClose={() => {
                        setShowViewEvaluationModal(false);
                        setSelectedVictimForView(null);
                    }}
                />
            )}
        </>
    );
};

export default ListVictims;

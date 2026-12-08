import type { PrecacheEntry, RuntimeCaching, SerwistGlobalConfig } from "serwist";
import { Serwist, NetworkFirst, NetworkOnly, CacheFirst, StaleWhileRevalidate } from "serwist";

// This declares the value of `injectionPoint` to TypeScript.
declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: WorkerGlobalScope;

// Plugin commun: n'enregistrer en cache que les réponses 200 OK.
const onlyOkResponses = {
  cacheWillUpdate: async ({ response }: { response: Response }) => {
    if (response && response.status === 200) return response;
    return null;
  },
};

/**
 * runtimeCaching custom — VOLONTAIREMENT SANS ExpirationPlugin pour les pages
 * et les données critiques, afin que l'app reste accessible hors-ligne
 * indéfiniment (ex: plusieurs semaines en mode avion).
 *
 * NB : on remplace intentionnellement `defaultCache` de @serwist/next/worker,
 * car il applique un TTL de 24 h aux pages HTML (cause du bug offline après
 * une journée).
 */
const apiPath = new URL(process.env.NEXT_PUBLIC_API_BASE_URL || '/', 'http://localhost').pathname.replace(/\/$/, '');
const runtimeCaching: RuntimeCaching[] = [
  // Les rapports de supervision et l’annuaire sont réservés au superviseur de la session.
  {
    matcher: ({ request, url }) => request.method === "GET" && url.pathname.startsWith(apiPath + '/') &&
      /^\/fiche-pecmu\/supervision\/(?:agents|statistiques)\/?$/.test(url.pathname.slice(apiPath.length)),
    handler: new NetworkOnly(),
  },
  // Le périmètre et les compteurs du registre dépendent du compte connecté.
  // Le repli hors ligne est géré dans la page, sans réutiliser une réponse d'un autre compte.
  {
    matcher: ({ request, url }) => request.method === "GET" && request.cache === "no-store" &&
      url.pathname.startsWith(apiPath + '/') &&
      /^\/fiche-pecmu(?:\/registre\/synthese)?\/?$/.test(url.pathname.slice(apiPath.length)),
    handler: new NetworkOnly(),
  },
  // Le statut et la photo sont propres à chaque transfert. Seules les lectures
  // entrent dans les règles de cache ci-dessous, les écritures vont déjà au réseau.
  {
    matcher: ({ url, sameOrigin }) => sameOrigin && /^\/api\/capture-telephone(?:\/|$)/.test(url.pathname),
    handler: new NetworkOnly(),
  },
  // Ces lectures vérifient le programme de la victime et la signature avant de valider un envoi.
  {
    matcher: ({ request, url }) =>
      request.method === "GET" && request.cache === "no-store" &&
      (/\/consentements-mpu\/(?:victime\/)?\d+\/?$/.test(url.pathname) ||
        (url.pathname.startsWith(apiPath + '/') && /^\/victime\/\d+\/?$/.test(url.pathname.slice(apiPath.length)))),
    handler: new NetworkOnly(),
  },
  // Les navigations du routeur Next reçoivent les composants de la version
  // déployée. Réutiliser leur cache historique si le réseau est coupé.
  {
    matcher: ({ request, url, sameOrigin }) =>
      sameOrigin && (request.headers.get("RSC") === "1" || url.searchParams.has("_rsc")),
    handler: new NetworkFirst({
      cacheName: "misc-cache",
      fetchOptions: { cache: "no-cache" },
      plugins: [onlyOkResponses],
    }),
  },

  // 1) Pages HTML (navigation) — NetworkFirst avec fallback cache permanent
  {
    matcher: ({ request, url }) =>
      request.mode === "navigate" ||
      request.destination === "document" ||
      url.pathname === "/" ||
      url.pathname.endsWith(".html"),
    handler: new NetworkFirst({
      cacheName: "pages-cache",
      plugins: [onlyOkResponses],
    }),
  },

  // 2) Données API (Next.js internes /api/*) — NetworkFirst permanent
  {
    matcher: ({ url }) => url.pathname.startsWith("/api/"),
    handler: new NetworkFirst({
      cacheName: "api-cache",
      networkTimeoutSeconds: 5,
      plugins: [onlyOkResponses],
    }),
  },

  // 3) Appels cross-origin vers le backend (core API) — NetworkFirst permanent
  {
    matcher: ({ url, request }) =>
      request.method === "GET" &&
      request.destination !== "image" &&
      request.destination !== "font" &&
      url.origin !== (self as unknown as { location: Location }).location.origin &&
      !url.hostname.includes("fonts.g"),
    handler: new NetworkFirst({
      cacheName: "external-api-cache",
      networkTimeoutSeconds: 5,
      plugins: [onlyOkResponses],
    }),
  },

  // 4) Scripts / styles / workers Next.js — StaleWhileRevalidate
  {
    matcher: ({ request }) =>
      request.destination === "script" ||
      request.destination === "style" ||
      request.destination === "worker",
    handler: new StaleWhileRevalidate({
      cacheName: "static-resources",
      plugins: [onlyOkResponses],
    }),
  },

  // 5) Images — CacheFirst, conservées tant qu'il y a de l'espace
  {
    matcher: ({ request }) => request.destination === "image",
    handler: new CacheFirst({
      cacheName: "images-cache",
      plugins: [onlyOkResponses],
    }),
  },

  // 6) Polices — CacheFirst long terme
  {
    matcher: ({ request, url }) =>
      request.destination === "font" ||
      url.hostname.includes("fonts.gstatic.com") ||
      url.hostname.includes("fonts.googleapis.com"),
    handler: new CacheFirst({
      cacheName: "fonts-cache",
      plugins: [onlyOkResponses],
    }),
  },

  // 7) Fallback générique (audio, vidéo, manifest, etc.)
  {
    matcher: () => true,
    handler: new StaleWhileRevalidate({
      cacheName: "misc-cache",
      plugins: [onlyOkResponses],
    }),
  },
];

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching,
});

serwist.addEventListeners();

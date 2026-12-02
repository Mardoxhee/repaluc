# 🔐 Variables d'Environnement

## 📋 Configuration Requise

Créez un fichier `.env.local` à la racine du projet avec les variables suivantes :

```bash
# API Base URL (Victimes, Documents)
NEXT_PUBLIC_API_BASE_URL=http://10.140.0.106:8006

# API Plan de Vie
NEXT_PUBLIC_API_PLANVIE_URL=http://10.140.0.104:8007

# URL de Logout
NEXT_PUBLIC_LOGOUT_URL=http://10.140.0.106:4201/login
```

## 📝 Description des Variables

### `NEXT_PUBLIC_API_BASE_URL`
- **Utilisation** : API principale pour les victimes, documents et PECMU
- **Endpoints** :
  - `/victime/*` - Gestion des victimes
  - `/document-victime/*` - Documents des victimes (upload, liste, téléchargement, modification et suppression)
  - `/minio/files/*` - Fichiers MinIO
  - `/minio/files/upload` - Upload de fichiers
  - `/fiche-pecmu/*` - Fiches d'enregistrement PECMU
  - `/acte-consentement-pecmu/*` - Actes de consentement PECMU
  - `/acte-medical-pecmu/*` - Actes médicaux PECMU
  - `/suivi-accompagnement/*` - Suivis et accompagnements PECMU

> PECMU n'ajoute pas de secret côté front. Cette URL doit pointer vers un backend qui expose les routes PECMU protégées par le JWT existant.

### `NEXT_PUBLIC_API_PLANVIE_URL`
- **Utilisation** : API pour le formulaire Plan de Vie
- **Endpoints** :
  - `/plan-vie-enquette/victime/:id` - Récupérer le formulaire d'une victime
  - `/plan-vie-enquette` - Créer/Mettre à jour un formulaire
  - `/question/type/plandevie` - Récupérer les questions

### `NEXT_PUBLIC_LOGOUT_URL`
- **Utilisation** : URL de redirection lors de la déconnexion
- **Endpoint** : Page de login

## 🔒 Sécurité

⚠️ **Important** :
- Ne jamais committer le fichier `.env.local`
- Utiliser `NEXT_PUBLIC_` uniquement pour les variables côté client
- Les URLs sont maintenant configurables par environnement

## 🚀 Utilisation

### Développement Local

```bash
# Copier le template
cp ENV_VARIABLES.md .env.local

# Éditer avec vos URLs
nano .env.local
```

### Production

Configurez les variables d'environnement dans votre plateforme de déploiement (Vercel, Netlify, etc.)

## 📦 Fichiers Modifiés

Les fichiers suivants utilisent maintenant les variables d'environnement :

1. **`app/reparations/components/formulaireplandevie.tsx`**
   - `API_PLANVIE_URL` pour tous les endpoints Plan de Vie

2. **`app/luc/components/VictimDetailModal.tsx`**
   - `NEXT_PUBLIC_API_BASE_URL` pour les victimes et documents

3. **`app/reparations/components/VictimDetailModal.tsx`**
   - `NEXT_PUBLIC_API_BASE_URL` pour les victimes et documents

4. **`components/layouts/header.tsx`**
   - `NEXT_PUBLIC_LOGOUT_URL` pour la déconnexion

5. **`app/context/FetchContext.tsx`**
   - `NEXT_PUBLIC_API_BASE_URL` comme base URL par défaut

6. **`app/reparations/services/pecmuApi.ts`**
   - `NEXT_PUBLIC_API_BASE_URL` via le `FetchContext` pour les endpoints PECMU

## ✅ Vérification

Pour vérifier que les variables sont bien chargées :

```javascript
// Dans la console du navigateur
console.log('API Base:', process.env.NEXT_PUBLIC_API_BASE_URL);
console.log('API Plan de Vie:', process.env.NEXT_PUBLIC_API_PLANVIE_URL);
console.log('Logout URL:', process.env.NEXT_PUBLIC_LOGOUT_URL);
```

## 🔄 Fallback

Si une variable n'est pas définie, le code utilise les valeurs par défaut :

```typescript
const API_PLANVIE_URL = process.env.NEXT_PUBLIC_API_PLANVIE_URL || 'http://10.140.0.104:8007';
const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://10.140.0.106:8006';
const logoutUrl = process.env.NEXT_PUBLIC_LOGOUT_URL || 'http://10.140.0.106:4201/login';
```

⚠️ **Recommandation** : Toujours définir les variables pour éviter d'exposer les URLs par défaut.

---

**Créé le** : 2025-11-04  
**Dernière mise à jour** : 2025-11-04

## Capture par téléphone

Depuis la fiche victime, l’agent peut afficher un QR code pour la photo de la victime ou pour sa pièce d’identité. Le téléphone ouvre la page publique `/capture-telephone`. Les deux appareils doivent pouvoir joindre la même application en HTTPS. Ils peuvent utiliser des réseaux différents.

Le serveur Next.js doit servir `/api/capture-telephone` et ses sous-routes et pouvoir vérifier la session du PC auprès de `NEXT_PUBLIC_API_BASE_URL`. La photo transite chiffrée par ce relais. Le lien expire après 15 minutes. Le relais admet jusqu’à 12 créations par jeton et 64 au total par fenêtre de 15 minutes. Le PC confirme la réception après l’écriture dans sa file IndexedDB. L’agent envoie ensuite la photo au dossier sur le serveur métier depuis **Réglages → Synchronisation**.

`CAPTURE_RELAY_DIR` désigne un répertoire privé accessible en écriture au processus Node (mode 0700). Par défaut, le relais utilise `repaluc-captures-v1` dans le répertoire temporaire du système. Si plusieurs instances Next servent le site, elles doivent partager ce répertoire sur un volume POSIX prenant en charge les liens durs atomiques, sous le même utilisateur système.

### Refus HTTP 413 pendant le transfert

Le téléphone envoie la photo chiffrée à `PUT /api/capture-telephone/{id}` sur le site frontend. Le relais accepte jusqu’à **8 388 636 octets** par requête (8 Mio de photo et 28 octets de chiffrement). Pour accepter toute cette plage, configurez la limite du corps de requête sur ce chemin à chaque intermédiaire HTTP. Si le réglage accepte uniquement des Mio entiers, utilisez **9 Mio**.

En cas de 413 en préproduction, relevez l’heure du test et vérifiez dans les journaux du proxy ou de la passerelle si le PUT a été transmis à Next.js. Si le frontal a rejeté la requête, ajustez sa limite sur ce chemin. Si la réponse vient du relais Next.js, comparez la taille du corps au plafond ci-dessus et vérifiez la version déployée.

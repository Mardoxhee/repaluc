# PECMU — Registre des fiches, activité d’encodage et supervision

La page **Réparations → PECMU** permet de consulter toutes les fiches accessibles ou seulement celles que l’agent a encodées, de filtrer par statut et de suivre le nombre moyen de fiches créées par jour, semaine et mois. Les sections 1 à 4 décrivent la route du registre. Les sections 5 à 8 décrivent l’annuaire OPS, les statistiques de supervision et la précision de l’issue médicale. Le frontend est branché sur ces contrats.

**Contrats déjà documentés.** `PECMU_WORKFLOW.md` décrit la liste paginée `GET /fiche-pecmu`, le filtre `workflowStatus` et les compteurs de parcours de `GET /fiche-pecmu/statistics`. `DOCUMENTATION_PECMU 1.md` décrit les champs de création `createdBy` et `createdAt`. Aucun de ces contrats ne fournit une page du registre filtrée sur l’auteur authentifié avec les compteurs d’encodage correspondants sur toute la sélection. La route ci-dessous est le contrat supplémentaire attendu.

## 1. Exposer la route

`GET /fiche-pecmu/registre/synthese`, relative à la base habituelle de l’API. Utiliser l’authentification Bearer et le même contrôle de lecture que `GET /fiche-pecmu`. La route reçoit les paramètres suivants.

| Paramètre | Format | Comportement |
|---|---|---|
| `scope` | `all` ou `mine` | `all` inclut les fiches lisibles de tous les encodeurs. `mine` sélectionne les fiches dont l’auteur est le compte authentifié. |
| `page`, `limit` | Entiers positifs | Le front envoie des pages numérotées à partir de 1 et `limit=20`. La pagination porte sur les groupes de fiches du registre. |
| `from`, `to` | Dates inclusives `YYYY-MM-DD` | Fenêtre des moyennes. Conserver dans la liste et dans ses totaux les fiches plus anciennes et celles sans date. |
| `status` | Code facultatif de la section 2 | Omis pour « Tous les statuts ». |
| `search` | Texte facultatif | Recherche partielle, insensible à la casse et aux accents, sur le nom de la victime, la référence `PECMU-<id>`, le code unique de victime lorsqu’il est disponible, la province, la localité ou le libellé du statut. |
| `filters` | Tableau JSON encodé dans la query string, facultatif | Chaque entrée contient trois chaînes `field`, `operator`, `value`. Appliquer les règles conjointement, en plus de `search`, `status` et `scope`. |

Voici deux règles avancées telles qu’elles apparaissent après décodage du paramètre `filters`.

```json
[
  { "field": "province", "operator": "equals", "value": "Ituri" },
  { "field": "age", "operator": "gt", "value": "18" }
]
```

| `field` dans `filters` | Valeur examinée | Opérateurs |
|---|---|---|
| `workflowStatus` | Code de l’étape du parcours | `equals` |
| `structurePriseEnCharge` | Structure ou partenaire de prise en charge de la fiche | `equals`, `contains`, `startsWith` |
| `province`, `sexe` | `province`, `sex` | `equals` |
| `territoire`, `nom` | `locality`, `victimName` | `equals`, `contains`, `startsWith` |
| `status` | Statut médical déclaré, champ `medicalStatus` de la fiche | `equals`, `contains`, `startsWith` |
| `age` | Âge numérique renseigné, y compris zéro | `equals`, `gt`, `lt` |

Comparer les textes après normalisation des accents, de la casse et des espaces de début et de fin. `gt` et `lt` sont stricts. Une valeur absente ne satisfait pas un critère renseigné. Valider les clés et opérateurs selon cette liste.

## 2. Construire l’ensemble de fiches

1. Sélectionner les fiches actives, non supprimées et lisibles dans le périmètre du demandeur. Le même périmètre s’applique aux données, aux identifiants et à tous les compteurs de la réponse.
2. Appliquer la recherche, les règles avancées et le statut demandé. Dédupliquer les résultats par **identifiant de fiche** avant tout comptage.
3. À ce stade, compter dans `meta.unattributedCount` les fiches dont l’auteur est absent ou indéterminé côté serveur. Calculer ce compteur avant de restreindre aux fiches de l’agent, quelle que soit la valeur de `scope`.
4. Pour `mine`, comparer l’auteur de la création à l’identité stable du compte authentifié. Les fiches d’auteur inconnu restent consultables sous `all` si les droits le permettent. L’auteur provient de l’enregistrement serveur ou de son audit. Le nom du médecin, celui du dernier modificateur et le droit d’édition ne déterminent pas l’auteur.
5. Le nombre de fiches distinctes restantes donne `meta.ficheCount`. Cet ensemble alimente à la fois les moyennes et le regroupement. Les moyennes couvrent donc toutes les pages.

Avec `scope=all`, un agent disposant de la lecture PECMU doit voir les fiches de ses collègues dans son périmètre. Si l’ancienne liste impose systématiquement une égalité sur l’auteur, réserver cette condition à `scope=mine`. Appliquer le même droit de consultation sur la liste par victime et à l’ouverture du dossier. Une fiche visible peut rester en lecture seule pour cet agent.

Le sélecteur principal accepte les 14 codes ci-dessous. Une fiche au statut administratif `SOUMIS` reste sélectionnable par « Soumis » pendant les soins. Elle est également sélectionnable par l’étape médicale qu’elle a atteinte. Une fiche `BROUILLON` est présentée comme brouillon, même si une étape initiale est préremplie. Pour des anciennes données, reconnaître les équivalents `DRAFT` et `SUBMITTED` à la lecture.

| Code | Libellé | Code | Libellé |
|---|---|---|---|
| `BROUILLON` | Brouillon | `SOUMIS` | Soumis |
| `CERTIFICATION_PENDING` | Certification en attente | `NOT_CERTIFIED` | Alerte non certifiée |
| `MEDICAL_DECISION_PENDING` | Décision médicale en attente | `NOT_ELIGIBLE` | Dossier non éligible |
| `CONSENT_PENDING` | Consentement en attente | `CONSENT_REFUSED` | Consentement refusé |
| `READY_FOR_CARE` | Prêt pour la prise en charge | `IN_CARE` | En cours de soins |
| `TRANSFERRED` | Transféré | `LOST_TO_FOLLOW_UP` | Perdu de vue |
| `CLOSURE_PENDING` | Clôture en attente | `CLOSED` | Clôturé |

Conserver les anciennes fiches sans étape dans « Tous les statuts ». Si seule l’information médicale libre existe, la retourner telle quelle dans `medicalStatus`. Elle ne suffit pas à attribuer une étape du workflow.

## 3. Renvoyer les groupes et les indicateurs

Regrouper d’abord les fiches sélectionnées par identifiant de victime maître (`victimeId` ou sa relation équivalente). Une fiche sans victime maître constitue son propre groupe, indexé par son `id`. Deux fiches sans lien maître et portant le même nom restent deux groupes distincts. Trier les groupes par leur fiche la plus récente (`createdAt` décroissant, puis `id` décroissant pour départager, dates absentes en dernier).

| Champ de réponse | Type et signification |
|---|---|
| `data` | Tableau des groupes de la page. Chaque groupe contient `fiche`, `ficheIds` et `medicalActCount`. |
| `data[].fiche` | Fiche représentative la plus récente du groupe parmi les fiches sélectionnées. Retourner la même fiche exploitable que dans `GET /fiche-pecmu`, y compris les valeurs F2 disponibles pour éditer les brouillons et les fiches sans statut, l’identité, le statut, l’étape et `access: {canRead, canEdit}` calculé pour le demandeur. |
| `data[].ficheIds` | Tableau des identifiants entiers positifs des fiches du groupe qui satisfont les filtres, distincts et incluant `fiche.id`. |
| `data[].medicalActCount` | Nombre entier d’actes médicaux distincts lisibles rattachés aux fiches de `ficheIds`. Renvoyer zéro si aucun. |
| `meta.page`, `meta.limit` | Page effectivement retournée et taille de page (20). Ramener une page devenue trop élevée à la dernière disponible. |
| `meta.total`, `meta.totalPages` | Nombre de **groupes** après filtrage, avant pagination. `totalPages = max(1, ceil(total / limit))`. Un registre vide retourne `data: []`, `page: 1`, `total: 0`, `totalPages: 1`. |
| `meta.ficheCount`, `meta.unattributedCount` | Compteurs définis à la section 2. Plusieurs fiches peuvent appartenir à un seul groupe. |
| `encoding.datedCount` | Nombre de fiches distinctes sélectionnées avec une date de création valide, toutes dates confondues. |
| `encoding.missingDates` | Nombre de fiches sélectionnées dont `createdAt` est absent ou invalide. `datedCount + missingDates = meta.ficheCount`. |
| `encoding.count` | Nombre de ces fiches dont la date de création appartient à l’intervalle inclusif `[from, to]`. Valeur entre zéro et `datedCount`. |

Tous les compteurs sont des nombres JSON entiers supérieurs ou égaux à zéro. Les indicateurs comptent les créations de fiches, y compris les brouillons enregistrés au serveur. Une mise à jour ou la soumission d’un brouillon conserve la date de création de la fiche.

Le front envoie trois mois glissants se terminant aujourd’hui en heure de Kinshasa. Par exemple, au 8 décembre 2026, le calcul couvre **du 9 septembre au 8 décembre inclus**, soit 91 jours. Pour un timestamp avec décalage ou `Z`, convertir l’instant en date civile `Africa/Kinshasa`. Pour une ancienne date sans heure ou un horodatage local sans fuseau, utiliser le jour civil enregistré. Le frontend calcule la moyenne quotidienne `count / jours`, hebdomadaire `count × 7 / jours` et mensuelle `count / 3`, jours sans encodage inclus. Le serveur renvoie les compteurs entiers.

### Exemple de lecture

```http
GET /fiche-pecmu/registre/synthese?scope=mine&page=1&limit=20&from=2026-09-09&to=2026-12-08&status=SOUMIS
Authorization: Bearer <jeton-de-recette>
```

```json
{
  "data": [
    {
      "fiche": {
        "id": 103, "victimeId": 70, "victimName": "Dossier de recette A",
        "status": "SOUMIS", "workflowStatus": "IN_CARE", "province": "Ituri",
        "createdAt": "2026-12-08T09:00:00Z", "createdBy": "agent.a",
        "access": { "canRead": true, "canEdit": true }
      },
      "ficheIds": [103, 102], "medicalActCount": 3
    },
    {
      "fiche": {
        "id": 101, "victimName": "Dossier de recette B",
        "status": "SOUMIS", "workflowStatus": "CLOSED", "createdAt": null,
        "createdBy": "agent.a", "access": { "canRead": true, "canEdit": false }
      },
      "ficheIds": [101], "medicalActCount": 0
    }
  ],
  "meta": { "page": 1, "limit": 20, "total": 2, "totalPages": 1, "ficheCount": 3, "unattributedCount": 1 },
  "encoding": { "count": 1, "datedCount": 2, "missingDates": 1 }
}
```

Dans ce jeu de recette, 102 date de juillet et partage la victime maître de 103. La date de création de la fiche 101 est inconnue. Une quatrième fiche soumise et lisible a un auteur inconnu et figure uniquement dans le compteur d’attribution pour cette vue personnelle.

## 4. Livrer et vérifier avec deux comptes

Pour une fiche existante dont le statut administratif est absent, vide ou représenté par le tiret historique, appliquer les mêmes droits d’édition F2 qu’à un brouillon. « Mettre à jour » utilise le `PUT /fiche-pecmu/:id` existant en omettant `status` pour conserver sa valeur. « Soumettre » utilise le `PATCH /fiche-pecmu/:id` existant avec `{"status":"SOUMIS"}`. Vérifier ces deux opérations sur la même fiche ainsi que le refus d’écriture pour un lecteur.

1. Donner à A et B la lecture de deux fiches soumises, une créée par chacun. A ouvre « Toutes les fiches » et retrouve les deux. Sur celle de B, l’API retourne les vrais droits de A. Avec « Mes fiches », A voit sa fiche et B voit la sienne. Une fiche hors du périmètre d’un lecteur reste absente de toutes ses listes et de tous ses compteurs.
2. Sur la fiche de A, enregistrer un épisode de soins. Filtrer successivement par « Soumis » et « En cours de soins ». Les deux filtres retrouvent cette fiche si son étape est `IN_CARE`. Enregistrer un brouillon pour B et vérifier que « Brouillon » le retrouve, y compris si `CERTIFICATION_PENDING` est prérempli.
3. Reproduire la réponse d’exemple avec deux fiches pour la même victime, une date antérieure, une date manquante et un auteur inconnu. Vérifier les deux lignes, les trois fiches sélectionnées, les trois actes de la première ligne et un seul encodage dans la période. Vérifier aussi qu’un `createdAt` du 8 septembre à 23 h 30 UTC est compté le 9 septembre à Kinshasa.
4. Avec au moins 21 groupes, parcourir les deux pages. Leur contenu change et les indicateurs sont identiques. Appliquer ensuite une recherche et un filtre de province. Contrôler ensemble les lignes, le total, le nombre de fiches et les indicateurs.
5. Retourner `200` avec le JSON décrit ci-dessus, même quand la sélection est vide. Retourner `400` pour une requête invalide, `401` pour une session invalide et `403` pour un accès refusé. Une erreur serveur doit remonter avec son statut d’échec.

Le client privilégie cette route. Un `404` ou `405` signalant son indisponibilité sur une ancienne version de l’API déclenche le repli sur la liste paginée existante. Un refus de lecture s’affiche comme erreur. Sur une erreur réseau ou 5xx, le front peut présenter la vue hors ligne si le cache local existe. Après livraison du contrat, l’ouverture du registre doit appeler la nouvelle route et recevoir sa page et ses indicateurs dans la même réponse. Le branchement est déjà présent dans [le service du registre](app/reparations/services/pecmuRegisterApi.ts). Les formules sont disponibles dans [le calcul d’activité](app/reparations/pecmu/pecmuEncodingRates.ts).

## 5. Annuaire des agents OPS

Les deux écrans **Dashboard → PECMU** et **Réparations → PECMU** utilisent les mêmes lectures de supervision. Authentifier le Bearer, vérifier le rôle **SUPERVISEUR** dans les autorisations FONOPS et appliquer le périmètre de lecture du demandeur sur **les deux routes**. Un agent OPS sans ce rôle reçoit `403` s’il appelle directement ces routes. Retourner `401` pour une session invalide. Utiliser `Cache-Control: private, no-store` pour les réponses de supervision.

**Nouvelle route** : `GET /fiche-pecmu/supervision/agents`, sans paramètres. La référence e‑admin est `GET /travel-workflow/agents` (`mg-log/lib/api/demandeVoyage.ts`, fonction `getTravelWorkflowAgents`, et `mg-log/service-voyage.md`, section « Fonctionnement détaillé du filtrage des agents »).

1. Parcourir la relation SSO `User → userApplication → authorisation → role`. Retenir les comptes actifs, autorisés dans l’application FONOPS et dans le périmètre du superviseur. Comparer le rôle normalisé à **OPS** (égalité du libellé après normalisation de casse, accents et espaces). Le superviseur peut aussi apparaître comme agent s’il possède réellement les deux rôles.
2. Dédupliquer sur `User.id`. Retourner l’annuaire complet, y compris les agents qui n’ont encodé aucune fiche. Utiliser le même identifiant stable pour l’attribution dans les statistiques et les noms uniquement pour l’affichage.
3. Renvoyer un tableau JSON, vide si aucun agent ne correspond. Exemple de réponse `200` :

```json
[
  {"id":42,"nom":"A","postnom":"","prenom":"Agent","email":"a@example.test"},
  {"id":57,"nom":"B","postnom":"","prenom":"Agent","email":"b@example.test"}
]
```

`id` est l’entier positif SSO. Le client le convertit en chaîne pour le sélecteur, la jointure et la requête statistique. Le frontend reprend le schéma de l’annuaire voyage. L’endpoint existant `GET /acte-medical-pecmu/supervisors/options` fournit des noms de superviseurs de soins pour le formulaire médical et reste distinct de cet annuaire. [Client d’accès et d’annuaire](app/reparations/services/pecmuManagementAccess.ts)

## 6. Statistiques de supervision

**Nouvelle route** : `GET /fiche-pecmu/supervision/statistiques?from=2026-09-09&to=2026-12-08`. Pour consulter le même rapport pour l’agent 42, ajouter `&agentId=42`.

| Paramètre | Format | Effet |
|---|---|---|
| `from`, `to` | Dates civiles obligatoires `YYYY-MM-DD`, bornes incluses, `from ≤ to` | Sélectionner les fiches créées pendant cette période, en heure de Kinshasa. L’écran propose par défaut trois mois glissants et accepte une période personnalisée. |
| `agentId` | Identifiant utilisateur SSO positif facultatif | Omis, il donne l’ensemble des auteurs autorisés. Présent, il sélectionne uniquement les fiches créées par cet agent OPS actif du périmètre. |

Valider les dates et les identifiants. Retourner `400` pour paramètres invalides, `403` pour absence du rôle requis, `403` ou `404` pour un agent inaccessible. Ne jamais élargir le résultat à tous les agents quand l’identifiant demandé est inconnu. L’endpoint documenté `GET /fiche-pecmu/statistics` (PECMU_WORKFLOW, §17.1) fournit les stocks globaux du parcours. Il manque la ventilation par auteur et date de création, les groupes province/mois et la fréquence des diagnostics. Les agrégats suivants doivent provenir **du même ensemble de fiches**.

1. **Base de calcul.** Constituer un ensemble distinct des `fiche.id` non supprimés et lisibles, y compris les dossiers clôturés, dont `createdAt` appartient à la période demandée. Utiliser l’intervalle semi-ouvert allant de minuit à Kinshasa le jour `from` à minuit le lendemain de `to`. Une date de création absente ne permet pas d’attribuer la fiche à cette période. Résoudre l’auteur depuis la relation de création ou l’audit serveur. Ne pas déduire l’auteur d’un nom de médecin ou d’un droit d’édition.
2. **Compteurs.** `encoded` compte toutes ces fiches, brouillons compris. `submitted` compte les fiches administrativement soumises (`SOUMIS` ou ancien `SUBMITTED`, en conservant la soumission d’un dossier ayant ensuite évolué). `closed` compte les fiches actuellement clôturées (`currentStatus/workflowStatus=CLOSED`). Un dossier peut appartenir aux deux derniers compteurs. La date de sélection reste la création pour les trois. Une nouvelle prise en charge, une soumission et une clôture ne créent pas de nouveau dossier.
3. **Par auteur.** Renvoyer `byAgent` avec une ligne par agent de l’annuaire autorisé, jointure externe et zéros explicites pour un agent sans activité. `agentId` dans **cette réponse** est la **chaîne décimale** de `User.id` (ex. `"42"`). Une consultation individuelle contient uniquement la ligne demandée, même si elle est à zéro. `otherAuthors` regroupe les dossiers des autres auteurs accessibles (rôle différent, agent aujourd’hui inactif, auteur sans rattachement fiable). En vue individuelle, ses trois compteurs valent zéro. Pour chaque colonne, `somme(byAgent) + otherAuthors = totals`.
4. **Regroupements.** Fournir une seule cellule `groups` par combinaison de la province de la fiche (`fiche.province`), de l’année et du mois de **création**. Utiliser le libellé canonique de province ou `null` si elle est absente, et deux entiers pour l’année et le mois (1 à 12). Chaque fiche appartient à une seule cellule. Les cellules sans fiche peuvent être omises. La somme de chaque colonne doit correspondre à `totals`. Le frontend réunit les cellules par province, année ou année/mois. Les changements de regroupement et les exports réutilisent le rapport affiché.
5. **Issues.** Pour chaque fiche de la sélection, retenir sa dernière issue médicale renseignée dans un épisode non supprimé, ordonnée par `outcomeDate` décroissante, puis `sequenceNumber` et `id` décroissants. Pour un historique sans date d’issue, utiliser la date de soins disponible puis la séquence pour départager. La situation est celle connue à la consultation. Compter une fois par fiche `DECEASED`, `LOST_TO_FOLLOW_UP` ou `STABILIZED_OR_CURED`. Un transfert ou l’absence d’issue ne contribue à aucun de ces trois compteurs. `stabilizedOrCured` couvre toutes les issues favorables. `unspecifiedFavorable` (entier obligatoire) compte parmi elles celles dont la précision est inconnue. `cured` compte les guérisons confirmées, y compris si la cohorte comporte des issues anciennes sans précision. Renvoyer `cured: null` uniquement lorsque toutes les issues favorables sont indifférenciées et qu’il y en a au moins une. En l’absence d’issue favorable, ces trois valeurs sont zéro. Les compteurs satisfont `0 ≤ unspecifiedFavorable ≤ stabilizedOrCured` et, si le nombre de guérisons est connu, `0 ≤ cured ≤ stabilizedOrCured − unspecifiedFavorable`.
6. **Diagnostics.** Exploiter les diagnostics médicaux saisis dans `medicalCare[].diagnosis`, une entrée par ligne (le formulaire joint la liste par `\n`). Normaliser espaces, accents et casse pour comparer, retenir un libellé lisible pour l’affichage. Compter chaque diagnostic au plus une fois **par fiche**, même répété dans plusieurs épisodes ou répété dans une saisie. Écarter les entrées vides. `topDiagnoses` contient **tous les ex æquo** au maximum de fréquence, et `[]` s’il n’y a aucun diagnostic renseigné. `cases` est le nombre de dossiers distincts du diagnostic, et non un nombre d’actes.

Retourner ce JSON directement, sans pagination et avec des compteurs entiers. Exemple de vue « Tous les agents » pour cinq fiches sur la période :

```json
{
  "from": "2026-09-09", "to": "2026-12-08",
  "totals": {"encoded":5,"submitted":3,"closed":2},
  "byAgent": [
    {"agentId":"42","encoded":4,"submitted":3,"closed":2},
    {"agentId":"57","encoded":0,"submitted":0,"closed":0}
  ],
  "otherAuthors": {"encoded":1,"submitted":0,"closed":0},
  "groups": [
    {"province":"Ituri","year":2026,"month":11,"encoded":2,"submitted":2,"closed":1},
    {"province":"Ituri","year":2026,"month":12,"encoded":2,"submitted":1,"closed":1},
    {"province":null,"year":2026,"month":12,"encoded":1,"submitted":0,"closed":0}
  ],
  "outcomes": {"deceased":1,"stabilizedOrCured":2,"unspecifiedFavorable":1,"cured":1,"lostToFollowUp":1},
  "topDiagnoses": [{"label":"Diagnostic A","cases":2},{"label":"Diagnostic B","cases":2}]
}
```

Les moyennes sont calculées dans le frontend à partir de `encoded`, jours sans encodage compris. L’unité hebdomadaire vaut sept jours. L’unité mensuelle suit les mois calendaires glissants depuis la borne de fin exclusive. Une fraction de mois est rapportée à la durée du mois glissant correspondant. Sur la période de l’exemple, les diviseurs sont 91 jours, 13 semaines et 3 mois. Les deux écrans et le fichier exporté utilisent le même calcul. Le rapport ne nécessite ni noms de victimes ni lignes individuelles de dossiers. [Service de supervision](app/reparations/services/pecmuManagementApi.ts)

## 7. Distinguer une guérison d’une stabilisation

Le champ existant `outcome` admet `STABILIZED_OR_CURED`. Pour alimenter le futur compteur exact, ajouter à la table d’épisode médical une précision **nullable** `outcomeDetail`, valeurs `CURED` (guéri) et `STABILIZED` (stabilisé). Conserver les anciennes valeurs combinées avec détail inconnu. Les notes libres et la seule clôture du dossier ne justifient aucune conversion automatique.

* Étendre le DTO du **PUT existant** `/acte-medical-pecmu/:id` avec `outcomeDetail?: "CURED" | "STABILIZED" | null`. Exemple de corps d’évolution : `{"outcome":"STABILIZED_OR_CURED","outcomeDate":"2026-12-08","outcomeDetail":"CURED"}`. Sur une issue favorable, l’omission conserve le détail précédent, et un `null` explicite l’efface. Une nouvelle issue favorable peut rester sans précision. Valider l’enum et renvoyer `400` si le client envoie un détail non nul avec une issue incompatible. Quand l’issue passe à `DECEASED`, `TRANSFERRED` ou `LOST_TO_FOLLOW_UP`, effacer l’ancien détail en base dans la même opération. Appliquer les autorisations d’évolution existantes.
* Renvoyer le détail dans `GET /acte-medical-pecmu/:id` et dans `medicalCare[]` de `GET /fiche-pecmu/:id/workflow`. Après déploiement en lecture **et** en écriture, ajouter `"supportsOutcomeDetail": true` à la **racine du snapshot de workflow**, au même niveau que `fiche` et `currentStatus`. L’ouverture d’un épisode, le transfert et la réadmission utilisent le POST de création existant. Le frontend renseigne la précision d’issue au moment du PUT. Une ancienne API sans signal garde le formulaire existant.

## 8. Recette de supervision

1. Créer en recette deux agents OPS actifs A et B, un OPS inactif, un utilisateur d’un autre rôle et un superviseur. Le superviseur voit A et B dans le sélecteur, même si B n’a encodé aucune fiche. Les deux routes de supervision refusent une requête directe d’un simple agent OPS.
2. Reproduire les cinq fiches de l’exemple pour des victimes fictives. Vérifier les mêmes totaux dans les deux écrans. B affiche trois zéros confirmés et un diagnostic vide. Sur A, quatre fiches appartiennent à la période et deux sont clôturées. Un filtrage par A n’inclut ni l’auteur extérieur ni les fiches d’un autre périmètre.
3. Grouper d’abord par province, puis par mois, puis par année. La province inconnue reste visible et décembre de deux années distinctes produit deux lignes dans la vue mensuelle. Les sommes restent identiques. Changer ensuite les dates et contrôler le recalcul. Tester une fiche créée à 23 h 30 UTC le jour précédant la date de début.
4. Répéter un même diagnostic dans deux épisodes du même dossier puis l’enregistrer sur une deuxième fiche. Attendre deux cas. Ajouter un deuxième diagnostic de même fréquence et vérifier les deux libellés, aussi dans l’export. Faire suivre une perte de vue par une issue favorable sur le même dossier : seule l’issue la plus récente entre dans les compteurs.
5. Enregistrer une évolution favorable précise, recharger le dossier, puis consulter le rapport. Un périmètre ne contenant que cette issue `CURED` donne `stabilizedOrCured=1`, `unspecifiedFavorable=0`, `cured=1`. Ajouter une autre fiche avec une ancienne issue favorable sans détail donne `stabilizedOrCured=2`, `unspecifiedFavorable=1`, `cured=1`. Remplacer l’issue du premier dossier par un décès efface sa précision, incrémente les décès et laisse uniquement le dossier historique parmi les issues favorables. Attendre alors `stabilizedOrCured=1`, `unspecifiedFavorable=1`, `cured=null`. Le formulaire doit toujours fonctionner contre l’ancienne API.
6. Exporter le périmètre sélectionné et comparer dates, totaux, regroupement et issues à l’écran. Simuler une erreur de service ou un refus : les écrans présentent une erreur à la place du rapport. La supervision n’essaie pas de déduire des statistiques privées de la liste générale des victimes.

## Correction des étapes d’une fiche PECMU existante

Le même parcours doit permettre à un rédacteur autorisé de revenir sur une étape déjà renseignée. L’ancienne documentation de workflow (§§3.2, 5, 6 et 11.2) réserve certaines écritures à l’étape courante. Le comportement attendu ci-dessous **étend les actions existantes** pour la correction. Vérifier ces règles dans l’API déployée. Les champs de certification et de décision relèvent de leurs actions dédiées. [Formulaire du dossier](app/reparations/pecmu/PecmuDossierModal.tsx) · [Client HTTP PECMU](app/reparations/services/pecmuWorkflowApi.ts)

| Opération | Appel du frontend | Résultat attendu après relecture |
|---|---|---|
| Corriger la certification ou remplacer sa note | `POST /fiche-pecmu/:id/certification` avec `{"certified":true,"certificationFile":"note-2.pdf"}`. Le nom est la référence renvoyée par MinIO. Le frontend garde la référence existante si aucune nouvelle pièce n’a été sélectionnée. | `GET /fiche-pecmu/:id/workflow` renvoie `certification: {"certified":true,"certificationFile":"note-2.pdf"}`. Le GET MinIO de cette référence fournit l’URL de consultation. |
| Corriger une certification en rejet | Après confirmation, même POST avec `{"certified":false}`. | Renvoyer explicitement `certification.certified=false`. Une ancienne note peut subsister dans l’historique. L’état courant correspond à la décision renvoyée. |
| Corriger la décision du pool | `POST /fiche-pecmu/:id/medical-decision` avec, par exemple, `{"eligible":true,"comment":"Motivation corrigée","decisionMakerName":"Médecin de garde","decisionDate":"2026-12-08"}`. `decisionMakerFunction` est facultatif. | Le workflow renvoie la valeur booléenne, la motivation, le nom et la date corrigés dans `medicalDecision`. Le dossier conserve ses consentements, soins et suivis. |

1. Contrôler le droit d’édition sur la fiche et la permission de l’action à chaque écriture. Autoriser une correction de données compatible avec l’état réel du dossier, y compris après un changement d’étape ou une clôture. Modifier une note, une date, un nom ou une motivation conserve l’avancement et la date de clôture.
2. Rattacher la nouvelle note et enregistrer la certification dans la même transaction métier. Si le nouvel upload réussit mais que la correction est refusée, conserver la précédente référence active. Le frontend peut réessayer avec la référence déjà téléversée. Lors d’une répétition du même POST, maintenir une seule certification ou décision courante sur la fiche.
3. Pour une correction d’éligibilité ou de certification qui contredit une étape déjà réalisée, conserver les actes enregistrés et appliquer les règles métier de cohérence. Si la correction est incompatible, répondre `409` avec un `message` précis, par exemple `{"statusCode":409,"message":"La certification ne peut pas être rejetée tant que la prise en charge médicale correspondante est active."}`. Après un refus, les valeurs serveur doivent rester identiques. Enregistrer dans l’historique l’auteur et la date de chaque correction acceptée.
4. **Recette.** Avec un dossier comportant déjà une certification, une décision et un soin, remplacer la note en gardant la certification positive. Vérifier la nouvelle note après réouverture, le même soin et la même étape courante. Modifier ensuite le médecin et la motivation. Sur un dossier sans soin, vérifier la correction d’une certification positive en rejet puis la relecture de la décision négative. Tester aussi une correction compatible sur un dossier clôturé et un refus pour un compte en lecture seule.

### Consentements, épisodes médicaux et réadmissions

* `PUT /acte-consentement-pecmu/:id` reçoit les champs corrigés. Par exemple `{"notes":null}` efface les notes, et `{"consentType":"REFUSAL","consentStatus":"REFUSED"}` corrige un type. Le champ existant `agent` contient le nom du médecin du pool qui a fait signer l’acte. Sur le POST, le formulaire transmet le nom saisi manuellement. Sur le PUT, conserver ce nom si le champ est absent et accepter une correction explicite, par exemple `{"agent":"Dr Amani"}`. L’auteur authentifié de la saisie ou de la correction relève de l’audit (`createdBy`, `updatedBy`). Pour un ancien acte dont le nom a été rempli depuis la session, la correction nécessite le nom figurant sur le document signé. L’ancien workflow (§7.3) interdisait le changement de type ou de statut dès le début des soins. Appliquer ici la validation métier d’une correction explicite, avec un 409 expliqué si le changement rend incohérent un acte dépendant.
* `PUT /acte-medical-pecmu/:id` reçoit uniquement les champs corrigés de l’épisode sélectionné, réadmission comprise. Accepter `null` pour effacer un champ facultatif, par exemple `{"appointmentDate2":null,"observation":"Suivi corrigé"}`. Le document de workflow (§§9.1 et 11.2) décrit des verrous sur les soins clôturés. Autoriser les corrections compatibles pour les épisodes historiques. Conserver leurs identifiants, séquences et liens de réadmission. Une correction sur un épisode ancien maintient l’épisode courant et le statut global du dossier. Renvoyer 409 avec la raison si une modification contredit une réadmission ou un transfert déjà réalisé. La correction des pièces reprend les routes de dépôt de l’épisode concerné, et celle du formulaire de clôture reprend `POST /fiche-pecmu/:id/documents/CLOSURE_FORM`.
* **Correction de la clôture médicale.** Le POST existant `/fiche-pecmu/:id/close` réalise la première clôture. Ajouter **PATCH** sur ce même chemin pour corriger une clôture existante avec le droit `fiche-pecmu:update`. Accepter les champs présents parmi `closureDate` (date ISO), `reason` (texte) et `notes` (texte ou null). Valider la date et le motif lorsqu’ils sont remplacés. Retourner 200 avec les données mises à jour ou 204. Garder la fiche clôturée, conserver l’événement initial et auditer la correction. Exemple de requête `{"closureDate":"2026-12-04","reason":"Motif corrigé"}`. Le GET de workflow doit exposer ces valeurs à la racine sous `"closure":{"reason":"Motif corrigé","closureDate":"2026-12-04","notes":null}`, y compris pour les clôtures déjà enregistrées.
* Les orientations conservent la route `POST /fiche-pecmu/:id/orientations` et son contrat existant (`orientations`, liste complète de codes, et `notes`). Un GET de workflow doit restituer `fiche.orientations` et `fiche.orientationNotes` après modification. Les suivis individuels utilisent le PUT existant `/suivi-accompagnement/:id`.

### Entrées psychologiques et clôture du suivi psychologique

Le document de workflow psychologique (§§6.4–6.7) décrit les POST d’ajout de séances, de visites et de clôture. Le client distingue la création et la correction dans le même formulaire. Pour déployer les corrections avec les mêmes droits et contrôles de périmètre que la modification du suivi psychologique, compléter le contrôleur comme suit. [Parcours médical](app/reparations/pecmu/PecmuDossierModal.tsx) · [Parcours psychologique](app/reparations/pecmu/PecmuPsychologicalCare.tsx) · [Service](app/reparations/services/pecmuWorkflowApi.ts)

| Opération | Requête | Réponse attendue |
|---|---|---|
| Corriger une séance existante | `PUT /prise-en-charge-psychologique-pecmu/:id/therapy-sessions/:entryId` avec par exemple `{"date":"2026-12-04","therapy":"Entretien individuel","notes":"Observation corrigée"}` | 200 ou 204. Au GET suivant même identifiant, nouveau contenu et nombre de séances inchangé. |
| Corriger une visite existante | `PUT /prise-en-charge-psychologique-pecmu/:id/home-visits/:entryId` avec par exemple `{"date":"2026-12-05","observations":"Date de visite corrigée"}` | 200 ou 204. Au GET suivant même identifiant, même nombre de visites. |
| Corriger après clôture | Étendre le `PUT /prise-en-charge-psychologique-pecmu/:id` existant aux champs partiels `closureDate` et `closureNotes`, par exemple `{"closureDate":"2026-12-06","closureNotes":"Observation corrigée"}`. Accepter aussi une correction de `postTherapyEvaluation` ou des champs cliniques et de la pièce via les routes existantes. | 200 ou 204. Le prochain GET renvoie les champs modifiés et le suivi toujours clôturé. |

1. Le `GET /prise-en-charge-psychologique-pecmu/by-fiche/:ficheId` doit fournir dans `therapySessions[]` et `homeVisits[]` un `id` entier positif et stable, y compris pour les entrées anciennes. Attribuer et persister ces identifiants si nécessaire. Exemple de séance renvoyée : `{"id":12,"date":"2026-12-04","therapy":"Entretien individuel","notes":"Observation corrigée","agent":"Agent initial"}`. Pour une entrée sans identifiant, le frontend signale la donnée manquante et garde l’ajout disponible.
2. Contrôler l’appartenance de chaque entrée à la prise en charge de l’URL, le droit de modification et les champs métier requis. Retourner 403 pour un accès en lecture seule, 404 pour une entrée absente de ce dossier, 400 pour une date ou un contenu invalide. Conserver le créateur et l’heure d’origine. Journaliser l’agent et la date de correction. Les écritures de correction conservent l’état de clôture, les effectifs et les liens historiques.
3. **Recette.** Dans une fiche avec deux épisodes médicaux et deux séances le même jour, modifier le rendez-vous du premier épisode puis la seconde séance et une visite. Recharger et contrôler les identifiants, les autres entrées et les effectifs. Corriger ensuite le motif de clôture médicale et l’évaluation psychologique après clôture. Le statut reste clôturé et l’historique contient les corrections. Vérifier qu’un refus 403 laisse les valeurs serveur intactes et que les POST d’ajout continuent de créer des entrées distinctes.

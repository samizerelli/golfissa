# Dictionnaire officiel des indicateurs marketing GolFissa

Référentiel unique et faisant foi pour l’ensemble des chiffres utilisés par **GolFissa** : API Marketing (`/api/admin/marketing-snapshot`, `/api/admin/marketing-snapshot/summary`), serveur MCP (`getMarketingSummary`, `getMarketingSnapshot`), export local Codex (`docs/marketing/donnees/snapshot.json`), portail administrateur (`/admin/stats`), plaquettes commerciales, benchmark GF-001 et présentations partenaires.

- **Logique centralisée** : [`server/lib/golfMetrics.ts`](../../server/lib/golfMetrics.ts) et [`server/services/marketingSnapshot.ts`](../../server/services/marketingSnapshot.ts).
- **Date d’extraction commune** : chaque réponse capture un horodatage unique `generatedAt` (UTC ISO-8601) utilisé à la fois comme date d’extraction et comme borne supérieure des fenêtres (`7`, `30`, `90`, `180`, `365` jours ou `all`).
- **Confidentialité** : exclusivement des agrégats anonymes en lecture seule (`SELECT`), appareils du propriétaire et de test exclus (`analytics_excluded_devices`), robots filtrés à l’entrée, garde-fou récursif `assertNoPiiInSnapshot`.

---

## 1. Périmètres géographiques (strictement emboîtés)

Les quatre zones de `byZone` sont **emboîtées** :

> **Marbella ⊂ Costa del Sol ⊂ Espagne ⊂ Monde**

**Règle absolue : ne jamais additionner deux zones entre elles** (les golfs, installations, recherches, réservations et favoris de Marbella sont déjà inclus dans la Costa del Sol, qui est incluse dans l’Espagne, qui est incluse dans le Monde).

| Identifiant (`id`) | Libellé | Règle golfs (catalogue) | Règle installations / sessions / actifs | Règle recherches (`searches`) |
|---|---|---|---|---|
| `marbella` | Marbella | `country = 'ES'` et distance Haversine ≤ 35 km du centre `(36.51, -4.885)` | `country = 'ES'` et ville dans la liste Marbella (Marbella, Benahavís, Puerto Banús, Nueva Andalucía, San Pedro, Ojén, Istán, Calahonda, Cabopino, Elviria, La Cala de Mijas…) | Terme Marbella/clubs locaux dans la requête, ou géoloc « Ma position » depuis la zone |
| `costa-del-sol` | Costa del Sol | `country = 'ES'` et `(lat ∈ [36.15, 36.90], lon ∈ [-5.45, -3.80])` (Sotogrande à Vélez-Málaga, inclut Marbella) | `country = 'ES'` et ville Costa del Sol (Marbella + Estepona, Sotogrande, Mijas, Fuengirola, Benalmádena, Torremolinos, Málaga, Alhaurín, Nerja, Vélez-Málaga…) | Terme Costa del Sol (inclut Marbella), ou géoloc « Ma position » depuis la zone |
| `espagne` | Espagne | `country = 'ES'` (Espagne entière, Baléares et Canaries comprises) | `country = 'ES'` | Terme Espagne (inclut Costa del Sol, Majorque, Costa Blanca, Canaries, Madrid, Barcelone…), ou géoloc en Espagne |
| `monde` | Monde | **Totalité du catalogue unifié** (tous pays, y compris les parcours sans code pays ISO-2 connus) | **Totalité** des installations / sessions non exclues | **Totalité** des recherches non exclues |

---

## 2. Catalogue unifié et dédoublonné des golfs

Tous les indicateurs golfs (`byZone[*].golfs`, `golfs.byCountry`, `golfs.totals` et `clubPortal.verifiedClubs`) sont calculés à partir d’un **catalogue canonique unique** (`loadUnifiedGolfCatalog`), construit en lecture seule à partir de `world_golfs` (répertoire mondial OpenStreetMap enrichi) et `golfs` (`WHERE is_demo = 0`, fiches vérifiées/relevées ou éditées via `/admin` et le Portail Club) :

1. **Fusion exacte par identifiant (`g.id = w.id`)** : les données vérifiées de `golfs` enrichissent et priment sur `world_golfs`.
2. **Dédoublonnage interne des fiches curatées** : deux lignes `golfs` portant le même nom normalisé à ≤ 1,5 km sans qualificatif de sous-parcours distinct (ex. doublon OSM way/relation pour un même club) sont fusionnées en **un seul parcours physique** (leurs identifiants restent liés par `aliasIds` pour les événements, réservations et favoris).
3. **Rattachement spatial 1-à-1 vers `world_golfs`** : une fiche curatée dont l’`id` est absent de `world_golfs` (ex. `curated-*` ou autre ID OSM) est rattachée à son homologue physique non encore curaté dans `world_golfs` (nom identique < 5 km, ou nom équivalent < 2 km, ou même domaine officiel ≤ 350 m), **sans jamais fusionner deux parcours distincts d’un même complexe** (`Old`/`New`, `North`/`South`, `East`/`West`, `Gold`/`Blue`/`Emerald`, `Albatros`/`Aigle`, `Faldo`/`O'Connor`, `II`/`III`, `Waterside`/`Old`, etc.).
4. **Ajout des parcours réellement absents de `world_golfs`** : les fiches vérifiées n’ayant aucun homologue dans `world_golfs` sont ajoutées au catalogue unifié comme parcours distincts, avec résolution déterministe du code pays ISO-2 (voisin `world_golfs` le plus proche ≤ 50 km, sinon zone géographique `coverage.ts`, sinon `UNKNOWN`).

Le champ `golfs.totals.catalogSources` expose à chaque appel la décomposition exacte (`worldDirectoryRows`, `curatedTableRows`, `curatedExactIdMatches`, `curatedSpatialMatches`, `curatedInternalDuplicatesMerged`, `curatedDistinctAdded`).

---

## 3. Dictionnaire complet des indicateurs

### 3.1. Indicateurs Golfs (identiques dans `byZone[*].golfs`, `golfs.byCountry[*]` et `golfs.totals`)

| Champ API | Définition exacte | Source base de données | Méthode de calcul | Critères d’inclusion / exclusion | Actualisation | Périmètre | Interprétation commerciale |
|---|---|---|---|---|---|---|---|
| `totalGolfs` *(et alias `golfs.totals.worldGolfs`)* | **Golf recensé** : nombre total de parcours de golf physiques uniques présents dans le catalogue unifié GolFissa. | `world_golfs` ∪ `golfs` (`is_demo = 0`) | Nombre d’entrées canoniques après fusion et dédoublonnage (`buildUnifiedGolfCatalogFromRows`). | **Inclus** : tous les parcours du répertoire mondial + fiches curatées distinctes absentes de `world_golfs`. **Exclus** : fiches démo (`is_demo = 1`) et doublons physiques fusionnés. | Temps réel à chaque requête (répertoire synchronisé à chaque `WORLD_DATA_VERSION` / `curated:version`). | Par zone, par pays, Monde. | Couverture brute du moteur de recherche (potentiel addressable). |
| `contactable` | **Golf joignable** : parcours disposant d’au moins un moyen de contact ou lien exploitable. | `phone`, `email`, `website`, `booking_url` (fusion `golfs` + `world_golfs`) | `isContactableCourse()` : au moins l’un des 4 champs est non vide après `TRIM`. | **Inclus** : téléphone, e-mail, site officiel ou URL de réservation renseigné. **Exclus** : parcours connus uniquement par nom/coordonnées (masqués par défaut sur la carte). | Temps réel à chaque requête. | Par zone, par pays, Monde. | Base exploitable visible par défaut sur la carte et prospectable. |
| `withWebsite` | **Golf disposant d’un site Web officiel**. | `COALESCE(g.website, w.website)` | Présence d’une URL non vide. | **Exclus** : chaînes vides, domaines rachetés/spam retirés lors des audits répertoire. | Temps réel à chaque requête. | Par zone, par pays, Monde. | Clubs dotés d’une présence officielle vérifiable (source de tarifs et de contact). |
| `withBookingUrl` | **Golf ayant une URL de réservation renseignée** (moteur dédié ou lien de réservation/site club). | `g.booking_url`, `w.booking_url` | Présence d’une URL de réservation exploitable (`effectiveBookingUrl !== null`). | Inclut les moteurs directs et les anciennes fiches dont `booking_url` pointe vers la page club. | Temps réel à chaque requête. | Par zone, par pays, Monde. | Base large des clubs orientant vers la réservation en ligne. |
| `withDirectBooking` | **Golf accessible à la réservation directe** : renvoie vers un moteur ou une page de réservation dédiée (hors simple accueil vitrine). | `booking_url` + `website` via `shared/engines.ts` | `isLiveBookingUrl(url) \|\| realBookingUrl(bookingUrl, website) !== null` (priorité au vrai lien de réservation `golfs` puis `world_golfs`, aligné sur `server/services/golfs.ts`). | **Inclus** : moteurs reconnus (Golfmanager, TeeOne, iMaster, Chronogolf, TeeItUp, ClubV1, PC Caddie, etc.) et sous-pages dédiées (`/book`, `/reservas`, …). **Exclus** : URL identique à la racine du site vitrine sans paramètre. | Temps réel à chaque requête. | Par zone, par pays, Monde. | Parcours réservables directement sans détour (argument clé B2C et partenaires). |
| `withLiveAvailability` | **Golf disposant de disponibilités en temps réel** : créneaux libres et tarifs du jour interrogés en direct sur le moteur du club. | `booking_url` via `isLiveBookingUrl()` (`shared/engines.ts`) | Hôte conforme `robots.txt` parmi : `*.golfmanager.com` (hors `eu*/uk*/us*/www`), `*.book[-v2\|play].teeitup.(golf\|com)`, `*.hub.clubv1.com/visitors/*`. | **Exclus** : moteurs interdisant les robots (`eu.golfmanager.com`, `brsgolf.com`, `intelligentgolf.co.uk`) tant qu’aucun accord partenaire n’est signé. | Temps réel à chaque requête. | Par zone, par pays, Monde. | Inventaire « temps réel » premium (disponibilité exacte à la date/heure choisie). |
| `withPrice` | **Golf disposant d’un tarif publié ou lu en temps réel** (green fee affiché au golfeur). | `prices`, `golfs.offers`, `world_golfs.prices`, `booking_url` | `curatedWithPrice \|\| hasWorldGreenFee \|\| withLiveAvailability`. | **Inclus** : au moins un green fee (`green_fee_18`, `green_fee_9`, `twilight`) avec `amount > 0`, OU une offre `offers` avec `amount > 0`, OU un moteur temps réel connecté. **Exclus** : tarifs accessoires seuls (voiturette, chariot, seau de balles sans green fee) et offres sans montant (`amount: null`). | Temps réel à chaque requête. | Par zone, par pays, Monde. | Transparence tarifaire réelle offerte aux utilisateurs. |
| `curatedGolfs` | **Golf disposant d’une fiche vérifiée** (hors démo). | `golfs` (`is_demo = 0`) | Parcours uniques du catalogue rattachés à au moins une fiche `golfs` (`is_demo = 0`), après dédoublonnage interne. | **Exclus** : `is_demo = 1` et doublons internes fusionnés. | Temps réel à chaque requête. | Par zone, par pays, Monde. | Nombre de parcours suivis qualitativement par l’équipe GolFissa ou les clubs. |
| `curatedWithPrice` | **Golf disposant d’une fiche vérifiée avec tarif** (green fee relevé ou offre tarifée). | `golfs` (`is_demo = 0`), `prices`, `golfs.offers` | `isCurated && (EXISTS green_fee_18/9/twilight avec amount > 0 \|\| offers[].amount > 0)`. | **Exclus** : fiches vérifiées sans green fee (ex. clubs membres uniquement, fiches temps réel pur sans grille statique, offres sans montant, accessoires seuls sans green fee) et doublons fusionnés. | Temps réel à chaque requête. | Par zone, par pays, Monde. | Qualité éditoriale vérifiée (fiches complètes avec tarifs sourcés et datés). |
| `verifiedByClub` *(et `clubPortal.verifiedClubs`)* | **Golf dont les informations tarifaires sont confirmées par le club**. | `golfs.price_reliability` | `isCurated && price_reliability = 'verified'` sur le catalogue unifié. | **Inclus** : clubs ayant validé leurs tarifs (via Portail Club ou validation directe). **Exclus** : tarifs `indicative` ou `unknown`, fiches démo. | Temps réel à chaque requête. | Par zone, par pays, Monde. | Preuve d’adoption B2B par les clubs (badge « Confirmé par le club »). |
| `golfs.totals.countries` | **Nombre de pays couverts** : nombre de codes pays ISO-2 distincts ayant au moins un golf recensé. | `country` du catalogue unifié | `COUNT(DISTINCT country)` pour `country ≠ 'UNKNOWN'`. | **Exclus** : la ligne technique `UNKNOWN` (actuellement 2 parcours sur territoires isolés sans code ISO dans OSM). | Temps réel à chaque requête. | Monde. | Empreinte géographique internationale de GolFissa. |

### 3.2. Audience, installations, activité, réservations et communauté

| Champ API | Définition exacte | Source base de données | Méthode de calcul | Critères d’inclusion / exclusion | Actualisation | Périmètre | Interprétation commerciale |
|---|---|---|---|---|---|---|---|
| `installs.totals` (`total`, `ios`, `android`, `web`) et `byZone[*].installs` | **Installations cumulées** depuis le lancement, ventilées par plateforme. | `analytics_installs` | Comptage d’`install_id` uniques depuis une requête atomique unique. | **Exclus** : appareils listés dans `analytics_excluded_devices` (appareils du propriétaire et simulateurs), robots filtrés à l’ingestion et builds TestFlight/Xcode (`__GF_TESTFLIGHT__`). | Temps réel à chaque requête. | Par zone (géoloc IP ville/pays), par pays, Monde. | Base installée nette (hors équipe/robots). |
| `installs.inWindow` | **Nouvelles installations** sur la fenêtre demandée (`windowDays`). | `analytics_installs.first_seen_at` | `first_seen_at >= generatedAt - windowDays`. | Mêmes exclusions que `installs.totals`. | Temps réel à chaque requête. | Par zone, par plateforme, Monde. | Vélocité d’acquisition sur 7 / 30 / 90 j. |
| `activeUsers` (`last7Days`, `last30Days`, `inWindow`) | **Utilisateurs / appareils actifs** distincts ayant eu au moins une visite sur la période. | `analytics_installs.last_seen_at` | `COUNT(*)` où `last_seen_at >= since7d / since30d / since`. | Mêmes exclusions que `installs.totals`. Invariant : `last7Days ≤ last30Days ≤ installs.totals.total`. | Temps réel à chaque requête. | Par zone, Monde. | Engagement réel (WAU / MAU appareils). |
| `activeUsers.sessionsInWindow` | **Sessions distinctes** sur la fenêtre demandée. | `analytics_events.session_id` | `DISTINCT session_id` dédoublonné par zone via ensemble (`Set`), évitant tout double comptage si une session change de ville/pays. | Appareils exclus écartés ; fenêtre `created_at >= since`. | Temps réel à chaque requête. | Par zone, Monde. | Volume de visites qualifiées. |
| `activity` (`searches`, `destinationPageViews`, `golfViews`, `bookingClicks`, …) | **Signaux d’intention et de demande** sur la fenêtre demandée. | `analytics_events` (+ résolution canonique des `golf_id` via le catalogue unifié) | Somme des événements par type (`search`, `page_view` sur `/golfs/:slug`, `golf_view`, `golf_book_click`, etc.). | Appareils exclus écartés ; aucune chaîne libre de recherche (`search_label`) ni identifiant personnel exporté. | Temps réel à chaque requête. | Par zone, par pays, top 100 golfs, jour par jour. | Mesure de la demande par destination et par club. |
| `bookings` (`attempts`, `confirmed`, `notBooked`, `pending`, `conversionRatePct`) | **Tentatives et confirmations déclaratives de réservation** sur la fenêtre demandée. | `booking_events` (requête atomique unique) | `attempts = COUNT(*)`, ventilé en `confirmed`, `not_booked`, `attempted` (`pending`). `conversionRatePct = round(confirmed / attempts * 100, 1)`. | Sessions et comptes associés à `analytics_excluded_devices` exclus (`NOT_OWNER_BOOKING`). | Temps réel à chaque requête. | Par zone, par canal, par plateforme, Monde. | **Attention** : `attempts` = clics sortants vers réservation ; `confirmed` = retour déclaratif utilisateur (non prouvé par le club tant qu’aucun suivi partenaire n’est branché). |
| `favorites` (`totalActive`, `uniqueGolfs`) | **Favoris actifs synchronisés** par les utilisateurs connectés. | `user_favorites` (`removed_at IS NULL AND is_demo = false`) | Somme des favoris actifs et nombre de parcours canoniques distincts (dédoublonnés via le catalogue unifié). | Favoris retirés (`removed_at IS NOT NULL`) et fiches démo exclus. | Temps réel à chaque requête. | Par zone, top 15 / 100 golfs, Monde. | Intérêt récurrent des golfeurs pour les parcours. |
| `accounts` (`totalAccounts`, `verifiedEmailAccounts`, `newAccountsInWindow`, `byLanguage`, `activeOutings`, `reviewsCount`, `pushDevicesByPlatform`) | **Comptes et communauté** (agrégats globaux sans aucune PII). | `users`, `outings`, `reviews`, `push_devices` | Comptages agrégés en lecture seule. | Avis démo (`is_demo = 1`) et avis masqués (`hidden_at IS NOT NULL`) exclus. | Temps réel à chaque requête. | Monde. | Taille de la communauté enregistrée et répartition linguistique (FR/EN/ES/DE/NL). |
| `clubPortal` (`verifiedClubs`, `tokensIssued`, `tokensUsed`) | **Adoption du Portail Club gratuit**. | Catalogue unifié (`verifiedByClub`) + `club_claim_tokens` | `verifiedClubs === golfs.totals.verifiedByClub` ; liens émis / utilisés dans `club_claim_tokens`. | Zéro e-mail ni jeton exposé. | Temps réel à chaque requête. | Monde. | Suivi de la prospection B2B clubs. |

---

## 4. Invariants mathématiques garantis automatiquement

Chaque appel à `buildMarketingSnapshot()` / `buildMarketingSnapshotSummary()` exécute `assertSnapshotConsistency()` et garantit :

1. **Égalité stricte Monde ↔ Totaux ↔ Somme des pays** :
   - Pour les 10 champs golfs (`totalGolfs`, `contactable`, `withWebsite`, `withBookingUrl`, `withDirectBooking`, `withLiveAvailability`, `withPrice`, `curatedGolfs`, `curatedWithPrice`, `verifiedByClub`) : `byZone['monde'].golfs[k] === golfs.totals[k] === Σ golfs.byCountry[k]`.
   - `golfs.totals.worldGolfs === golfs.totals.totalGolfs`.
   - `byZone['espagne'].golfs[k] === golfs.byCountry['ES'][k]`.
   - `clubPortal.verifiedClubs === golfs.totals.verifiedByClub`.
   - `byZone['monde'].installs`, `activeUsers`, `bookings`, `favorites` === leurs blocs totaux respectifs.
2. **Emboîtement strict des zones** :
   - Pour chaque compteur : `marbella ≤ costa-del-sol ≤ espagne ≤ monde`.
3. **Inclusions statistiques** (dans chaque zone et chaque pays) :
   - `0 ≤ withLiveAvailability ≤ withDirectBooking ≤ withBookingUrl ≤ contactable ≤ totalGolfs`
   - `0 ≤ withWebsite ≤ contactable ≤ totalGolfs`
   - `0 ≤ curatedWithPrice ≤ curatedGolfs ≤ totalGolfs`
   - `0 ≤ curatedWithPrice ≤ withPrice ≤ totalGolfs`
   - `0 ≤ withLiveAvailability ≤ withPrice ≤ totalGolfs`
   - `0 ≤ verifiedByClub ≤ curatedGolfs ≤ totalGolfs`
   - `bookings.confirmed + bookings.notBooked + bookings.pending === bookings.attempts`
   - `favorites.uniqueGolfs ≤ favorites.totalActive`
   - `activeUsers.last7Days ≤ activeUsers.last30Days ≤ installs.totals.total`
4. **Alignement Summary ↔ Snapshot** : `getMarketingSummary` dérive directement de `getMarketingSnapshot` sans recalcul indépendant.

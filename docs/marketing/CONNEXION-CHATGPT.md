# Connexion de ChatGPT à l’API Marketing GolFissa

Guide permanent pour connecter **ChatGPT** (Custom GPT Actions) en lecture seule à l’API marketing de production de GolFissa, sans coût supplémentaire et sans accès aux données personnelles.

## 1. Architecture et sécurité

- **Lecture seule stricte** : seuls des endpoints `GET` existent (`SELECT` uniquement côté base). Toute requête `POST`, `PUT`, `PATCH` ou `DELETE` est refusée (`401`).
- **Zéro donnée personnelle (RGPD)** : aucun e-mail, nom d’utilisateur, adresse IP, identifiant d’appareil, identifiant de session, identifiant de compte ni contenu de message/recherche. Un garde-fou récursif (`assertNoPiiInSnapshot`) bloque toute fuite avant sérialisation.
- **Appareils du propriétaire exclus** des statistiques d’installations, d’utilisateurs actifs, de recherches et de réservations.
- **Authentification** : en-tête `Authorization: Bearer <MARKETING_READ_TOKEN>` uniquement (comparaison en temps constant, jamais en paramètre d’URL, jamais par cookie, rate-limit `20 req/min`, `Cache-Control: no-store`).
- **Secret protégé** : stocké en secret (`is_secret: true`) dans Netlify (contexte `production` uniquement) et dans `~/.claude/golfissa-private/marketing-token` (`chmod 600`, hors git). Dans ChatGPT, il est saisi une seule fois dans le coffre chiffré **Authentification** de l’Action — jamais dans le prompt, ni dans la conversation, ni dans GitHub.
- **Coût supplémentaire** : **0 €** (fonction Netlify existante + Custom GPT Actions inclus dans ChatGPT).

## 2. Endpoints en production

Base URL : `https://www.golfissa.com`

| Endpoint | Accès | Taille | Usage |
|---|---|---|---|
| `GET /api/admin/marketing-snapshot/summary` | Bearer requis | ~10 Ko | **Recommandé pour ChatGPT** : KPI complets pour Marbella, Costa del Sol, Espagne et Monde + top 20 pays + top 15 favoris |
| `GET /api/admin/marketing-snapshot` | Bearer requis | ~60 Ko | Snapshot complet : `byZone`, les ~191 pays (`golfs.byCountry`), séries par jour et top 100 golfs |
| `GET /api/admin/marketing-snapshot/openapi.json` | Public (schéma seul) | ~7 Ko | Spécification OpenAPI 3.1.0 à importer directement dans ChatGPT (aucune donnée, aucun secret) |

### Paramètres de requête (facultatifs)

- `days` : `7`, `30`, `90` (défaut), `180`, `365` ou `all` (fenêtre temporelle pour l’activité, les installations sur la période et les réservations).
- `zone` : `marbella`, `costa-del-sol`, `espagne` ou `monde` (filtre `byZone` sur une zone précise ; omis = les 4 zones).

### Périmètres des 4 zones (`byZone`, strictement emboîtées)

1. **`marbella`** : Espagne (`ES`), rayon de 35 km autour de Marbella (`36.51, -4.885`).
2. **`costa-del-sol`** : Espagne (`ES`), rectangle `36.15..36.90 N, -5.45..-3.80 E` (Sotogrande / San Roque à Vélez-Málaga).
3. **`espagne`** : Espagne entière (`ES`).
4. **`monde`** : Tous les pays.

### Dictionnaire exact des indicateurs

- `golfs.totalGolfs` : nombre de golfs recensés dans le répertoire mondial (`world_golfs`).
- `golfs.contactable` : golfs joignables (téléphone, e-mail, site officiel ou lien de réservation renseigné).
- `golfs.withWebsite` : golfs disposant d’un site web officiel.
- `golfs.withBookingUrl` : golfs ayant une URL de réservation renseignée.
- `golfs.withDirectBooking` : golfs accessibles en réservation directe (moteur ou page de réservation dédiée, excluant les simples pages d’accueil vitrine).
- `golfs.withLiveAvailability` : golfs reliés à un moteur de disponibilités en temps réel (Golfmanager live, TeeItUp, ClubV1).
- `golfs.withPrice` : golfs affichant au moins un green fee (tarif publié/relevé ou lu en temps réel).
- `golfs.curatedWithPrice` : fiches vérifiées/relevées (`golfs`) contenant au moins un green fee.
- `golfs.verifiedByClub` : clubs ayant eux-mêmes confirmé leurs tarifs via le portail club.
- `installs` : `{ total, ios, android, web, inWindow }` (hors appareils propriétaire/test).
- `activeUsers` : `{ last7Days, last30Days, inWindow, sessionsInWindow }` (appareils/visiteurs distincts actifs et sessions, anonymes).
- `activity` : `searches`, `destinationPageViews`, `golfViews`, `mapClicks`, `bookingClicks`, `websiteClicks`, `callClicks`, `directionsClicks`, `shares`, `favoriteClicks`.
- `bookings` : `attempts`, `confirmed`, `notBooked`, `pending`, `conversionRatePct`, `byChannel`, `byPlatform`.
- `favorites`, `accounts` (totaux, langues, parties actives, avis publiés, appareils push par plateforme) et `clubPortal`.

## 3. Procédure de connexion dans ChatGPT (2 minutes, une seule fois)

1. **Copier le jeton sans l’afficher** (dans le Terminal du Mac) :
   ```bash
   pbcopy < ~/.claude/golfissa-private/marketing-token
   ```
2. Dans **ChatGPT** › **Explorer les GPT** › **+ Créer** (ou ouvrir ton GPT *Directeur Marketing GolFissa*) › onglet **Configurer**.
3. Descendre jusqu’à **Actions** › cliquer sur **Créer une nouvelle action**.
4. Cliquer sur **Importer à partir d’une URL** et saisir :
   ```
   https://www.golfissa.com/api/admin/marketing-snapshot/openapi.json
   ```
   Puis cliquer sur **Importer** (les deux actions lecture seule `getMarketingSummary` et `getMarketingSnapshot` apparaissent automatiquement).
5. Cliquer sur **Authentification** :
   - Type : **Clé API**
   - Type d’authentification : **Bearer**
   - Clé API : coller (`⌘V`) le jeton depuis le presse-papiers, puis **Enregistrer**.
   - Vider aussitôt le presse-papiers dans le Terminal : `pbcopy < /dev/null`.
6. Dans **Politique de confidentialité**, renseigner :
   ```
   https://www.golfissa.com/confidentialite
   ```
7. Cliquer sur **Tester** en face de `getMarketingSummary` : ChatGPT affiche une réponse `200 OK` avec les chiffres réels de Marbella, Costa del Sol, Espagne et Monde.
8. Cliquer sur **Enregistrer / Mettre à jour** (visibilité : **Moi uniquement**).

### Instructions recommandées à coller dans le Custom GPT

```text
Tu es le directeur marketing et commercial de GolFissa (www.golfissa.com), moteur de recherche indépendant de golf.
Avant de rédiger toute plaquette, étude concurrentielle, tableau de bord ou rapport chiffré, appelle l'action getMarketingSummary (et getMarketingSnapshot uniquement si tu as besoin du détail de tous les pays ou des séries quotidiennes).
Règles strictes :
- N'invente jamais un chiffre. Cite uniquement les chiffres retournés par l'API avec la date generatedAt.
- Ne confonds jamais golfs.withPrice (tarifs publiés/relevés ou temps réel), golfs.curatedWithPrice (fiches vérifiées avec tarif) et golfs.verifiedByClub (tarifs confirmés directement par le club).
- Ne demande ni ne traite jamais de données personnelles d'utilisateurs.
```

## 4. Accès local de Codex (complémentaire, sans clé)

En parallèle, **Codex local** (`codex exec` sur le Mac) continue de lire directement le fichier local `docs/marketing/donnees/snapshot.json` (ignoré par git), actualisable à tout moment via `npm run marketing:snapshot`.

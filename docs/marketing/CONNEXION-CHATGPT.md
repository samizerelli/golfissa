# Connexion de ChatGPT à GolFissa via MCP (Lecture seule)

Guide permanent pour connecter **ChatGPT Plus**, **ChatGPT Work** (et tout client MCP : Claude Code, Cursor, MCP Inspector) en lecture seule aux statistiques marketing en direct de GolFissa, **sans coût supplémentaire** et **sans accès aux données personnelles**.

## 1. Serveur MCP distant (méthode principale — ChatGPT Plus & ChatGPT Work)

- **URL du serveur MCP (Streamable HTTP)** : `https://www.golfissa.com/mcp`
- **Authentification** : **OAuth 2.1 avec PKCE (`S256`) + Dynamic Client Registration / CIMD** (gérés directement par GolFissa, sans service tiers ni surcoût).
  - Découverte RFC 9728 : `https://www.golfissa.com/.well-known/oauth-protected-resource`
  - Métadonnées OAuth 2.1 (RFC 8414) : `https://www.golfissa.com/.well-known/oauth-authorization-server`
- **Outils exposés (lecture seule stricte, `readOnlyHint: true`, `destructiveHint: false`)** :
  1. `getMarketingSummary` *(recommandé, ~10 Ko)* : KPI agrégés et anonymes pour **Marbella**, **Costa del Sol**, **Espagne** et **Monde** (paramètres facultatifs : `days` = `7|30|90|180|365|all`, `zone` = `marbella|costa-del-sol|espagne|monde`) + top 20 pays + top 15 favoris.
  2. `getMarketingSnapshot` *(détaillé, ~60 Ko)* : snapshot complet avec les ~191 pays, séries quotidiennes et top 100 golfs.
- **Sécurité & révocation instantanée** :
  - Aucun outil d’écriture, de modification ou de suppression n’existe.
  - Aucune donnée personnelle (zéro e-mail, nom, IP, identifiant d’appareil/session/compte ; garde-fou `assertNoPiiInSnapshot`).
  - Les redirections OAuth sont restreintes à `chatgpt.com`, `chat.openai.com`, `platform.openai.com`, `claude.ai` et `localhost`.
  - Tous les jetons OAuth émis sont signés par HMAC-SHA256 dérivé de `MARKETING_READ_TOKEN` : remplacer cette variable dans Netlify révoque instantanément tous les accès.

### Installation pas à pas dans ChatGPT (2 minutes, 1 seule fois)

1. **Activer le mode Développeur (si ce n’est pas déjà fait)** :
   - Ouvre [chatgpt.com](https://chatgpt.com) › clique sur ton profil en bas à gauche › **Paramètres** › **Applications et connecteurs** (ou *Sécurité / Paramètres avancés*) › active **Mode développeur** (*Developer mode*).
2. **Ajouter le connecteur / plugin MCP GolFissa** :
   - Va dans **Applications / Plugins / Connecteurs** › clique sur **+ Créer** / **Ajouter un serveur MCP personnalisé** (*Add custom MCP server*).
   - **Nom** : `GolFissa Marketing`
   - **Description** : `Statistiques marketing GolFissa en lecture seule (Marbella, Costa del Sol, Espagne, Monde).`
   - **URL du serveur MCP** :
     ```text
     https://www.golfissa.com/mcp
     ```
   - **Authentification** : **OAuth** (ne saisis pas de jeton brut ; ChatGPT découvre automatiquement `/.well-known/oauth-protected-resource` et s’enregistre tout seul).
   - Coche la case de confirmation et clique sur **Créer**.
3. **Autoriser l’accès sur GolFissa** :
   - ChatGPT ouvre la page d’autorisation sécurisée `https://www.golfissa.com/api/mcp/oauth/authorize`.
   - Saisis ton **mot de passe administrateur GolFissa** (ou la clé `MARKETING_READ_TOKEN`), puis clique sur **Autoriser (lecture seule)**.
   - ChatGPT revient automatiquement, enregistre les jetons chiffrés (avec renouvellement automatique) et détecte les deux outils `getMarketingSummary` et `getMarketingSnapshot`.
4. **Tester dans une nouvelle conversation** :
   - Ouvre une **nouvelle conversation** (pas un chat temporaire), sélectionne le connecteur **GolFissa Marketing** (via `@` ou le menu Outils/Connecteurs) et demande :
     > Appelle `getMarketingSummary` et affiche le tableau complet pour Marbella, la Costa del Sol, l’Espagne et le monde.

*(Si jamais le Mode développeur / serveur MCP personnalisé n’apparaissait pas sur ton interface ChatGPT Plus, préviens Antigravity : un export automatique quotidien vers ta boîte Gmail peut être activé en quelques minutes en secours.)*

---

## 2. Indicateurs retournés par `getMarketingSummary`

Référentiel complet et définitions officielles : **`docs/marketing/DICTIONNAIRE-INDICATEURS.md`**.

Pour chacune des 4 zones strictement emboîtées (**Marbella** ≤ 35 km ⊂ **Costa del Sol** ⊂ **Espagne** ⊂ **Monde** — **ne jamais additionner les zones**) :

- `golfs.totalGolfs` : parcours physiques uniques recensés (catalogue unifié dédoublonné `world_golfs` ∪ `golfs` hors démo ; identique à `golfs.totals.totalGolfs` et `golfs.totals.worldGolfs` pour le monde).
- `golfs.contactable` : golfs joignables (téléphone, e-mail, site officiel ou lien de réservation).
- `golfs.withWebsite` : golfs avec site web officiel.
- `golfs.withBookingUrl` : golfs ayant une URL de réservation renseignée.
- `golfs.withDirectBooking` : golfs accessibles en réservation directe (moteur temps réel ou page dédiée, hors simple accueil vitrine).
- `golfs.withLiveAvailability` : golfs reliés en temps réel (Golfmanager live, TeeItUp, ClubV1).
- `golfs.withPrice` : golfs affichant au moins un green fee (> 0) publié/relevé ou lu en temps réel.
- `golfs.curatedGolfs` : parcours uniques disposant d’une fiche vérifiée (`golfs` hors démo).
- `golfs.curatedWithPrice` : fiches vérifiées uniques contenant au moins un green fee (> 0) ou une offre tarifée (> 0) — strictement identique entre `byZone[monde]` et `golfs.totals`.
- `golfs.verifiedByClub` : clubs ayant eux-mêmes confirmé leurs tarifs (`price_reliability = 'verified'`).
- `installs` : `{ total, ios, android, web, inWindow }` (appareils propriétaire exclus).
- `activeUsers` : `{ last7Days, last30Days, inWindow, sessionsInWindow }` (visiteurs/appareils distincts anonymes et sessions dédoublonnées par zone).
- `activity` (`searches`, `destinationPageViews`, `golfViews`, `mapClicks`, `bookingClicks`, `websiteClicks`, `callClicks`, `directionsClicks`, `shares`, `favoriteClicks`), `bookings` (`attempts`, `confirmed`, `conversionRatePct`, par canal/plateforme), `favorites`, `accounts` et `clubPortal`.

---

## 3. Autres modes d’accès (tous en lecture seule sur la même API)

- **API REST directe** (`Authorization: Bearer <MARKETING_READ_TOKEN>`) :
  - `GET https://www.golfissa.com/api/admin/marketing-snapshot/summary`
  - `GET https://www.golfissa.com/api/admin/marketing-snapshot`
  - Schéma OpenAPI 3.1.0 public : `GET https://www.golfissa.com/api/admin/marketing-snapshot/openapi.json`
- **Clients MCP techniques (Claude Code, Cursor, MCP Inspector)** : connexion directe sur `https://www.golfissa.com/mcp` avec `Authorization: Bearer <MARKETING_READ_TOKEN>` (ou via OAuth 2.1).
- **Codex local (sur Mac, sans clé)** : lit directement le fichier local `docs/marketing/donnees/snapshot.json` (ignoré par git, actualisé via `npm run marketing:snapshot`).

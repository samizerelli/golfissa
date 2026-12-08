# GolFissa, moteur de recherche indépendant du golf : audit et propositions

*Claude (directeur), 08/12/2026. Réponse à la note stratégique « Évolution stratégique, accès utilisateurs et modèle économique Kayak–Skyscanner ».*

> **Validé par Sami le 08/12/2026** : architecture (A à E) et calendrier P0 à P3. P0 et P1 peuvent démarrer. P2 attend le premier accord partenaire et le choix de la structure de facturation ; la publicité attend une décision séparée.

## En bref

1. **L'usage sans compte existe déjà.** Recherche, géolocalisation, fiches, disponibilités, comparaison des prix, sites officiels et liens de réservation marchent sans inscription. Seules les fonctions sociales (amis, invitations envoyées, parties) demandent un compte.
2. **Sur les trois modes d'inscription, un seul marche partout en production.** L'e-mail et le mot de passe fonctionnent (plus un lien de connexion par e-mail sur le site). Google est codé mais désactivé (identifiants absents sur Netlify). Apple fonctionne dans l'app iPhone, mais le bouton est masqué sur le site.
3. **La mesure d'audience est déjà solide et respectueuse de la vie privée** : 17 types d'événements, sans adresse IP, conservation 13 mois, robots filtrés. Il lui manque trois choses pour le modèle Kayak : savoir si le visiteur est connecté, d'où il vient (source d'acquisition) et des clics sortants vérifiables côté serveur.
4. **Rien n'existe encore pour facturer.** Pas de registre des partenaires, pas de tarifs CPC ou CPA, pas de lien d'affiliation, pas de preuve de réservation venant d'un partenaire. Les « réservations confirmées » actuelles sont **déclarées par l'utilisateur** (« Avez-vous réservé ? ») : elles ne peuvent jamais servir de base de facturation.
5. **Proposition** : quatre phases, la première en quelques jours et à 0 € (activer Google, compléter la mesure, ajouter une redirection sortante comptée côté serveur). La facturation CPC et CPA ne sera construite qu'une fois un premier accord partenaire signé, pour ne pas développer à vide.

## 1. Audit de l'existant

### Accès sans compte

| Fonction | Sans compte | Où |
|---|---|---|
| Recherche de golfs (ville, carte, autour de moi) | Oui | `src/state/search.tsx`, `src/pages/MapLayout.tsx` |
| Géolocalisation | Oui | `src/lib/geo.ts` |
| Fiches des clubs | Oui | `src/pages/GolfPage.tsx` |
| Disponibilités en temps réel (Golfmanager, TeeOne, TeeItUp, ClubV1 ; Rakuten GORA au Japon une fois `RAKUTEN_APP_ID` posé) | Oui | `server/services/availability.ts` |
| Comparaison des green fees (club, greenfee365, Leading Courses, Golfscape, GolfNow…) | Oui | `src/components/BookingButton.tsx` |
| Site officiel, téléphone, itinéraire, WhatsApp, e-mail | Oui | `src/components/ResultsList.tsx` |
| Redirection vers le moteur de réservation (date pré-remplie) | Oui | `src/lib/booking.ts` |
| Favoris | Oui, sur l'appareil ; synchronisés entre appareils avec un compte | `src/lib/favorites.tsx` |
| Préparer une invitation | Oui ; **l'envoi** demande un compte | `src/components/InviteScreen.tsx` |
| Amis, parties, notifications | Compte requis | `server/routes/social.ts`, `server/routes/push.ts` |

Le principe « l'inscription n'est jamais un obstacle » est donc déjà respecté pour la recherche et la comparaison. Rien à redévelopper.

### Inscription et connexion (vérifié en production le 08/12/2026 sur `/api/auth-providers`)

| Méthode | Site | iPhone | Android | État |
|---|---|---|---|---|
| E-mail + mot de passe (confirmation de l'adresse par lien, 48 h) | Oui | Oui | Oui | Actif |
| Lien de connexion par e-mail | Oui | Proposé, à vérifier | Proposé, à vérifier | Actif sur le site ; le retour dans l'app après clic sur le lien n'a pas été testé |
| Google | Non | Non | Non | **Code prêt, désactivé** : `AUTH_GOOGLE_ID` et `AUTH_GOOGLE_SECRET` absents sur Netlify |
| Apple | Masqué | Oui (natif) | n/a | Bouton du site masqué à cause d'une fausse alerte de Chrome ; réactivable avec `AUTH_APPLE_WEB_BUTTON=1` |

### Mesure des interactions

- **Mesure d'audience maison** (`server/lib/analytics.ts`, `src/lib/analytics.ts`) : identifiant d'installation aléatoire sur l'appareil, aucune adresse IP stockée, zone déduite de la connexion (pays, région, ville), coordonnées de recherche jamais gardées, conservation 13 mois, robots et appareils du propriétaire exclus. Aucun outil tiers, aucun fingerprinting.
- **Événements déjà comptés** : `session_start`, `page_view`, `search` (avec nombre de résultats), `golf_view`, `golf_map_click`, `golf_book_click`, `golf_website_click`, `golf_call_click`, `golf_directions_click`, `golf_share`, `golf_favorite`, `filter_change`, `friend_request`, `friend_remind`, `contact_invite`, `outing_create`, `signup`.
- **Traçabilité des réservations** (`booking_events`, `POST /api/bookings/attempt`) : chaque tentative avec golf, canal (11 canaux : club en ligne, greenfee365, Leading Courses, Golfscape, GolfNow, GORA, site, téléphone, WhatsApp, e-mail, recherche), plateforme, date, heure, joueurs et prix estimé. Statut `attempted`, puis `confirmed` ou `not_booked` **selon la réponse de l'utilisateur**.
- **Tableau de bord** `/admin/stats` : jour par jour, régions et villes, clubs les plus vus et cliqués, canaux de réservation, golfs les plus réservés, exports CSV. `/admin/coverage` : couverture des prix et du temps réel par région.
- **API marketing** (`GET /api/admin/marketing-snapshot`, jeton dédié, chiffres agrégés et anonymes) et **serveur MCP** en lecture seule pour ChatGPT (`/mcp`, OAuth 2.1, 2 outils : résumé et snapshot complet).

### Écarts avec la note stratégique

| Demandé | État | Remarque |
|---|---|---|
| Inscrit ou non inscrit | Manque | `user_id` est volontairement toujours vide dans la mesure d'audience. Proposition : un simple indicateur « connecté oui/non », sans identifiant |
| Source d'acquisition | Manque | Ni UTM ni domaine d'origine enregistrés |
| Recherches sans résultat | Partiel | Le nombre de résultats est envoyé ; il suffit de l'exposer comme indicateur |
| Consultation des tarifs et utilisation du comparateur | Partiel | Fiche vue et clic de réservation comptés ; l'ouverture du comparateur n'est pas un événement distinct |
| Clics sortants vérifiables (base du CPC) | Manque | Les clics partent du navigateur vers le partenaire ; le serveur ne les voit que par l'analytique, qui peut être bloquée ou falsifiée |
| Registre des partenaires, tarifs CPC/CPA, relevés mensuels | Manque | |
| Réservations confirmées avec preuve | Manque | Seul le déclaratif existe |
| Annulations, montants dus, états estimé / confirmé / facturé / encaissé | Manque | |
| Publicité (impressions, clics) | Absent, et c'est voulu | La politique de confidentialité promet « aucune publicité » : à modifier avant tout affichage publicitaire |
| Alertes de disponibilité ou de baisse de prix, historique des recherches | Manque | |
| Parrainage et ambassadeurs | Absent | |
| Benchmark GF-001 | Introuvable dans le dépôt | À déposer par Codex dans `docs/marketing/` |

## 2. Ce qui demande vraiment un compte

| Sans compte (à garder ouvert) | Compte justifié |
|---|---|
| Recherche, carte, géolocalisation | Synchroniser les favoris entre appareils |
| Fiches, disponibilités, comparaison des prix | Alertes de disponibilité et de baisse de prix (il faut un e-mail ou un appareil à prévenir) |
| Sites officiels, téléphone, itinéraire, réservation | Historique des recherches entre appareils (sur un seul appareil, il peut rester local) |
| Favoris sur l'appareil | Amis, invitations envoyées, parties, rappels |
| Partage d'un golf ou d'un lien d'invitation | Statut d'ambassadeur et suivi de ses gains |
| Répondre à une invitation reçue | Premium, s'il existe un jour |

Le parrainage peut fonctionner **sans compte pour le filleul** : le lien du parrain porte un code, attribué côté serveur au premier clic de réservation du filleul. Seul le parrain a besoin d'un compte pour voir ses résultats.

## 3. Architecture proposée

### A. Mesure d'audience sans consentement (déjà en place, à compléter)

La CNIL dispense de consentement une mesure d'audience qui reste strictement interne, anonyme, sans recoupement avec d'autres traitements, avec une conservation limitée et des résultats seulement statistiques. GolFissa est déjà dans ce cadre. À ajouter, sans en sortir :
- un indicateur `connecté` (oui/non), sans identifiant de compte ;
- la source d'acquisition à l'ouverture de la session : paramètres `utm_*` et domaine d'origine (jamais l'URL complète) ;
- les événements `price_compare_open` (ouverture du comparateur) et `search_no_result` (ou un filtre sur `results = 0`) ;
- le tout exposé dans `/admin/stats`, l'API marketing et le MCP.

Pas d'IDFA ni de suivi entre applications : l'app iOS n'a donc pas besoin de la fenêtre de consentement ATT d'Apple. Les déclarations de confidentialité (App Store et Google Play) doivent être mises à jour à chaque nouveau champ collecté.

### B. Clics sortants comptés côté serveur (fondation du CPC)

- Une route `GET /go/:offre` enregistre le clic dans une table `outbound_clicks` (golf, partenaire, canal, plateforme, session, prix affiché, horodatage), puis redirige (302) vers le partenaire, en ajoutant son paramètre de suivi s'il existe un accord.
- Marquage antifraude au moment du clic : robot (même filtre que l'analytique), doublon (même session, golf et partenaire en moins de 30 minutes), cadence anormale. Seuls les clics « qualifiés » restent facturables.
- Ça marche de la même façon avec ou sans compte, sur le web, iOS et Android.
- `booking_events` reste l'enregistrement de l'intention ; le clic serveur en devient la preuve.

### C. Registre des partenaires et relevés CPC

- Table `partners` : nom, type (club, plateforme), tarif CPC, tarif CPA (%), devise, dates du contrat, modèle de lien de suivi.
- Relevé mensuel par partenaire, figé une fois émis pour rester auditable : clics qualifiés × tarif. Export CSV pour la facture.
- **À construire seulement après la signature du premier accord** : avant, les tarifs n'existent pas.

### D. Conversions CPA avec preuve

- Table `conversions` alimentée **uniquement** par le partenaire : webhook signé (HMAC), postback, API, ou import d'un relevé CSV de rapprochement.
- Chaque conversion est reliée au clic d'origine par l'identifiant passé dans le lien. Champs : joueurs, montant, commission, annulation ou remboursement.
- Quatre états distincts dans tous les rapports : estimé, confirmé, facturé, encaissé.
- Le « Avez-vous réservé ? » actuel reste un indicateur séparé, **réservations déclarées**, jamais facturé.

### E. Publicité (plus tard)

Elle demande un bandeau de consentement (CMP), une mise à jour de la politique de confidentialité (qui promet aujourd'hui « aucune publicité ») et l'étiquette « Sponsorisé ». À ne lancer qu'une fois le trafic suffisant.

## 4. Neutralité, garantie dans le code

- Le classement des résultats ne doit jamais lire les tarifs CPC ou CPA. Un test automatique le vérifiera, pour qu'aucun agent ne puisse le changer par mégarde.
- Les offres directes des clubs, rémunérées ou non, restent affichées, sans exclusion ni exclusivité.
- Tout contenu payé est marqué « Sponsorisé » et séparé des résultats.
- Une page publique « Comment GolFissa gagne de l'argent » expliquera le modèle (transparence, et argument face aux clubs).

## 5. Contraintes à connaître

- **RGPD et ePrivacy** : rester dans l'exemption de mesure d'audience (A). Tout suivi publicitaire ou partagé avec un partenaire demande le consentement.
- **Apple** : la connexion avec Apple est déjà proposée dans l'app, donc ajouter Google sur iPhone reste conforme (règle 4.8). Mettre à jour les « App Privacy Details » à chaque nouveau champ.
- **Google Play** : formulaire « Sécurité des données » à tenir à jour ; Google à activer sur Android.
- **Commercial** : les programmes d'affiliation des plateformes (greenfee365, Leading Courses, GolfNow, Golfscape…) et leurs conditions **sont à vérifier une par une** (rôle de Codex). Aucune hypothèse de tarif dans le code avant un accord écrit.
- **Juridique et fiscal** : facturer un CPC ou un CPA demande une structure qui émet des factures (TVA, pays). Décision de Sami, avant la phase 3.
- **robots.txt** : les règles actuelles (pas de lecture des moteurs qui l'interdisent) s'appliquent aussi aux futures alertes de prix.

## 6. Calendrier proposé, par priorité

| Phase | Contenu | Qui | Effort estimé | Coût |
|---|---|---|---|---|
| **P0, cette semaine** | Activer Google (Sami crée le client OAuth dans Google Cloud ; Antigravity pose les variables et teste site, iPhone, Android). Décider du bouton Apple sur le site | Sami + Antigravity | 0,5 jour | 0 € |
| **P1** | Mesure complétée (A) + clics sortants côté serveur et antifraude (B) + nouveaux indicateurs dans `/admin/stats`, l'API marketing et le MCP | Antigravity, contrôlé par Claude | 3 à 5 jours | 0 € (une publication Netlify) |
| **P2, dès le premier accord partenaire** | Registre des partenaires, relevés CPC, réception des conversions CPA, quatre états de revenus | Antigravity | 4 à 6 jours | 0 € |
| **P3** | Alertes de disponibilité et de prix, historique des recherches, parrainage sans compte pour le filleul | Antigravity | 5 à 8 jours | e-mails et notifications ; coût à chiffrer |
| **Plus tard** | Publicité avec consentement | à décider | | |

Les efforts sont des estimations en jours de travail d'agent, à confirmer par Antigravity après lecture du code.

**Marché pilote** : la priorité des intégrations se décidera à partir de la part réelle de chaque moteur de réservation sur la Costa del Sol et à Marbella. Elle se calcule depuis `/admin/coverage` (tâche de Claude) et doit être confrontée au benchmark GF-001 dès qu'il sera dans le dépôt. Golfmanager ou TeeOne ne passent pas automatiquement en tête.

## 7. KPI : avis sur la hiérarchie proposée

D'accord sur l'ordre général, avec trois précisions :
- **« Réservations générées »** : à séparer en *déclarées* (aujourd'hui) et *prouvées par le partenaire* (après P2). Seules les secondes valent 10/10.
- **« Golfs avec comparaison multisource »** : à définir précisément, par exemple au moins deux sources de prix datées de moins de 30 jours.
- **« Clics vers les fournisseurs »** : compter les clics *qualifiés* côté serveur (après P1), pas les clics bruts.

L'inscription passe en indicateur secondaire (5/10) : d'accord.

## 8. Décisions demandées à Sami

1. Valider l'architecture (A à E) et le calendrier P0 à P3.
2. P0 : créer le client OAuth Google (Antigravity peut préparer le pas-à-pas) et décider si le bouton Apple revient sur le site.
3. Valider l'indicateur « connecté oui/non » et la source d'acquisition dans la mesure d'audience.
4. Confirmer qu'aucune publicité n'est affichée avant une décision séparée.
5. Désigner le premier partenaire à approcher pour un accord CPC ou CPA, sur proposition de Codex à partir de GF-001.
6. Structure de facturation : à décider avant P2.

## 9. Répartition une fois validé

- **Antigravity** : P0 (technique), P1, P2, P3, avec un compte rendu dans le JOURNAL.
- **ChatGPT (Codex)** : déposer GF-001 dans `docs/marketing/`, plan commercial et marketing V3.0 (positionnement « Search. Compare. Play. », KPI révisés, programmes d'affiliation des plateformes à vérifier, parrainage), page « Comment GolFissa gagne de l'argent ».
- **Claude** : part de chaque moteur de réservation sur le marché pilote, contrôle par sondage du travail d'Antigravity, relecture du plan V3.0, test de neutralité du classement.

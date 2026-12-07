# Relais Claude → Antigravity (si Claude n'a plus de crédits)

Règle du propriétaire (07/12/2026) : si Claude est à court de crédits, Antigravity reprend les tâches ci-dessous. **Dans ce cas seulement**, Antigravity est autorisé à écrire `server/data/world-golfs.ndjson.gz` (fichier normalement réservé à Claude), en suivant exactement ces étapes.

## Sites officiels dans 12 pays : étapes 1 à 3 FAITES (c073e41, +28 sites). Reste l'étape 4 (contacts) si besoin.

## Historique : sites officiels manquants dans 12 pays (lancée le 07/12/2026)
Pays : AR, CL, CN, ID, PH, IN, AU, KR, MX, MY, JP, ZA. Objectif : au moins 40 % des golfs avec leur site, puis prix là où les clubs les publient.

1. **Recherche** (déjà lancée par Claude, peut être relancée sans risque, elle reprend où elle en est) :
   `npx tsx scripts/discover-sites.mts guess ~/.claude/golfissa-private/discover-12pays.jsonl 6000 7 AR,CL,CN,ID,PH,IN,AU,KR,MX,MY,JP,ZA`
   Journal : `~/.claude/golfissa-private/discover-12pays.log`. Domaines nationaux ajoutés pour CL, CN, ID, PH, IN, MY dans `scripts/discover-sites.mts`.
2. **Contrôle** : ouvrir 10 lignes au hasard du fichier `.jsonl` et vérifier que le site est bien celui du golf (nom, ville). Au moindre doute, supprimer la ligne.
3. **Application** : `npx tsx scripts/discover-sites.mts apply ~/.claude/golfissa-private/discover-12pays.jsonl`, puis augmenter `WORLD_DATA_VERSION` dans `server/db/worldGolfs.ts`.
4. **Contacts** (téléphone et e-mail publiés par le club) : `npx tsx scripts/discover-sites.mts contacts ~/.claude/golfissa-private/contacts-12pays.jsonl tous AR,CL,CN,ID,PH,IN,AU,KR,MX,MY,JP,ZA` puis `apply-contacts` sur le même fichier.
5. `npm run build` et `DATABASE_PATH=:memory: npm test`, puis commit `data(world): …` de `server/data/world-golfs.ndjson.gz` et `server/db/worldGolfs.ts` uniquement, push, et une ligne dans le JOURNAL.

Règles : robots.txt respecté, User-Agent `GolFissa/1.0`, aucune donnée inventée.

## Autres suivis de Claude
- Plateformes partenaires (JP, KR, CN, MY, ID, PH, IN, AU, MX, AR, CL, ZA) : repérage et approche par Codex (`docs/marketing/partenaires-plateformes.md`) ; intégration des données par Claude (ou Antigravity en relais) seulement après accord écrit de la plateforme.
- Indexation Search Console : tâche planifiée quotidienne (9h), fichiers `~/.claude/golfissa-indexing/todo.txt` et `done.txt`.
- Relecture marketing quotidienne (18h) : `docs/marketing/AVIS-CLAUDE.md`.
- Japon : attendre la réponse de Rakuten (partenariat), ne rien collecter sans accord.
- Chine : pas de partenariat sans accord de Sami ; seulement les sites officiels publics.

## Mise à jour du 07/12/2026 (soir) : Antigravity devient directeur adjoint
Sami confie la direction à Antigravity pendant que ses crédits Claude sont épuisés. Points ouverts :
1. **MARKETING_READ_TOKEN** : la clé est dans `~/.claude/golfissa-private/marketing-token` (600). Sami doit la coller dans Netlify (Environment variables), puis redéployer. Ensuite, lancer `npm run marketing:snapshot`, vérifier l'absence de données personnelles et prévenir Codex.
2. **Google Play** : compte vérifié (identité, Android, téléphone ; profil de paiement AE). À faire : premier AAB signé, test fermé de 12 testeurs pendant 14 jours (plan des testeurs demandé à Codex), puis production.
3. **Partenaires** : `docs/marketing/envois-partenaires.md` (17 plateformes, messages « aucune contrepartie, aucune commission »). Sami envoie lui-même depuis contact@golfissa.com. Intégrer les prix seulement après un accord écrit (stockage, affichage, liens).
4. **Logo** : Sami n'a pas encore choisi parmi les propositions 2 à 15.
5. **iOS** : build 81 seulement après l'approbation de la 1.0.5 par Apple, puis fiches App Store DE/NL.
6. **Tâches planifiées** : indexation Search Console (9 h, 28 URL restantes) et relecture marketing (18 h). Elles tournent dans Claude et s'arrêtent si les crédits manquent : Antigravity relit `docs/marketing/` à la place.
Règles inchangées : AGENTS.md (identifiants Apple, paiements, aucune donnée inventée, brouillons d'e-mail seulement, commits ciblés, le propriétaire arbitre).
7. **Circuit marketing pendant l'absence de Claude** (décision de Sami, 07/12/2026) : Antigravity informe directement ChatGPT (Codex) en lançant `codex exec -s workspace-write` dans le dossier du projet, ou par une ligne dans le JOURNAL adressée à Codex. Il commite les fichiers de Codex (le sandbox de Codex ne peut pas commiter). Sami n'est sollicité que pour arbitrer ou pour ce que lui seul peut faire.

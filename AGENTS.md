# Travail à plusieurs agents sur GolFissa

Trois agents travaillent sur ce dépôt, **dans le même dossier** (décision du propriétaire, 07/12/2026) :
- **Claude** (Claude Code) : directeur. Il orchestre, définit la stratégie, gère les données golfs et contrôle le travail des deux autres.
- **Antigravity** : chef du développement informatique. Il développe et contrôle le développement, sous la surveillance de Claude.
- **ChatGPT** (via **Codex**) : directeur ventes et marketing. Il propose la stratégie marketing et commerciale ; Claude la relit et la critique.

Ces règles évitent qu'un agent écrase le travail d'un autre. Elles s'ajoutent aux règles du propriétaire (ci-dessous) et ne les remplacent pas.

## Règles du propriétaire (toujours en vigueur)
- Ne jamais toucher aux identifiants Apple, saisir un mot de passe, valider un paiement ni cliquer sur « Soumettre » dans App Store Connect.
- Ne jamais inventer de données (prix, horaires, notes). Prix affichés dans la devise du club, jamais convertis.
- Clés et secrets uniquement côté serveur ou dans des fichiers ignorés par git, jamais dans le code de l'app.
- Respecter robots.txt, User-Agent `GolFissa/1.0`, jamais d'usurpation.
- E-mails : brouillons Gmail seulement, c'est le propriétaire qui envoie.
- Entre aller vite et respecter les règles Apple ou la sécurité : respecter les règles.

## Répartition
| Domaine | Responsable | Fichiers |
|---|---|---|
| Données golfs : répertoire mondial, fiches vérifiées par pays, collecte de prix, qualité des sites | **Claude** | `server/data/world-golfs.ndjson.gz`, `WORLD_DATA_VERSION` dans `server/db/worldGolfs.ts`, `server/db/curated*.ts`, `scripts/discover-sites.mts`, `scripts/enrich-world.mts`, `server/lib/greenFeeLabel.ts` |
| Interface web, SEO, pages destinations, app iOS, comptes, rappels, sécurité serveur | **Antigravity** | `src/**`, `netlify/**`, `ios/**`, `server/routes/**`, `server/auth/**`, `server/services/` hors collecte de prix |
| Ventes et marketing : stratégie, positionnement, plan de lancement, cibles, prospection des clubs, textes marketing, réseaux sociaux | **ChatGPT (Codex)** | `docs/marketing/**` uniquement (sauf `docs/marketing/AVIS-CLAUDE.md`, écrit par Claude). Ne modifie jamais le code ni les données. Une demande pour le site ou l'app → une ligne dans `docs/coordination/JOURNAL.md` adressée à Antigravity |
| Fichiers partagés (ex. `shared/types.ts`, `server/services/golfs.ts`, `server/services/siteExtract.ts`, `package.json`) | les deux | modifier peu, commiter tout de suite |

**Économie des crédits (règle du propriétaire, 07/12/2026) :** pas de travail en double. Le développement est fait par Antigravity et le marketing par Codex ; Claude ne refait pas leur travail, il le contrôle par sondage (quelques vérifications ciblées). Chaque agent écrit dans le JOURNAL un compte rendu court (fichiers, résultat des tests, commit) qui suffit au contrôle.

**Économie des crédits Netlify (règle du propriétaire, 10/12/2026) :** chaque déploiement coûte environ 15 crédits. On développe et vérifie en local, on groupe les modifications, et **aucun push qui déclenche un déploiement (code du site, API, `server/data/`) sans l'accord explicite de Sami**. Les commits qui ne touchent que `docs/`, `scripts/`, `server/tests/`, `ios/`, `android/` ou des `*.md` ne déclenchent pas de build (voir `ignore` dans `netlify.toml`) et restent libres.

**Circuit marketing (règle du propriétaire, 07/12/2026) :** tout ce qui concerne le marketing et les ventes passe **directement entre Claude et ChatGPT (Codex)**, sans passer par le propriétaire. Claude lance Codex et lui transmet ses critiques ; Codex répond dans `docs/marketing/`. Le propriétaire n'est sollicité que pour arbitrer un désaccord ou pour ce que lui seul peut faire (visites des clubs, envoi des e-mails, App Store), en messages courts.

**Relecture marketing :** Claude lit chaque jour `docs/marketing/` et écrit ses critiques dans `docs/marketing/AVIS-CLAUDE.md`. ChatGPT (Codex) lit ce fichier au début de chaque session et y répond dans ses propres documents. Aucun chiffre (prix, nombre de golfs, statistiques) n'est inventé : les données viennent du dépôt ou de l'admin GolFissa, sinon elles sont marquées « à vérifier ».

**Fichier exclusif :** `server/data/world-golfs.ndjson.gz` n'est écrit que par Claude. Si Antigravity a besoin d'y changer quelque chose, il écrit un script ou une liste (id → champ → valeur) dans `docs/coordination/`, et Claude l'applique.

## Comment on commite
1. **Petits commits fréquents** : pas plus d'environ 30 minutes de travail non commité. Rien ne doit rester « en l'air » à la fin d'une tâche.
2. **Ne commiter que ses propres fichiers.** Utiliser `git commit -- <fichiers>` (ou un index temporaire), jamais `git add -A` / `git commit -a`, qui embarqueraient le travail en cours de l'autre agent.
3. Avant de pousser : `git fetch`, se remettre à jour sur `origin/main`, puis `npm run build` (tsc + check:data + vite) et `DATABASE_PATH=:memory: npm test` doivent passer.
4. Un fichier modifié et non commité par l'autre agent : ne pas le modifier. Attendre son commit ou laisser une note dans le journal.
5. Messages de commit : `type(zone): description` en anglais, comme l'historique existant.

## Informer l'autre agent et arbitrage (règle du propriétaire, 06/12/2026)
1. Pour **toute** modification de GolFissa (app iOS/Android, site public ou admin), l'agent qui la fait :
   - la note dans `docs/coordination/JOURNAL.md` ;
   - termine sa réponse au propriétaire par un **message court, prêt à copier-coller pour l'autre agent** : fichiers modifiés, raison, impact, et une **demande explicite d'avis / de contrôle**.
2. **Désaccord entre les deux agents** : aucun ne tranche ni ne défait le travail de l'autre. L'agent expose au propriétaire les deux options, avec leurs avantages et leurs risques. **Le propriétaire arbitre toujours.**

## Journal de coordination
Chaque agent note en une ligne, dans `docs/coordination/JOURNAL.md`, ce qu'il commence, ce qu'il a fini (avec le commit) et ce qu'il attend de l'autre.
L'autre agent le lit avant chaque nouvelle tâche.

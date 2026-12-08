# Connexion sécurisée de ChatGPT à Google Tasks (liste « GolFissa » uniquement)

Guide permanent pour connecter **ChatGPT Plus / ChatGPT Work** (ou tout client MCP) à la **seule liste Google Tasks « GolFissa »** via un serveur MCP dédié, **sans coût supplémentaire (0 €)** et **sans toucher au serveur MCP GolFissa Marketing existant (`/mcp`)**.

---

## 1. Architecture & garanties de sécurité

- **Serveur MCP dédié et isolé** : `https://www.golfissa.com/mcp-tasks` (`netlify/functions/mcp-tasks.mts`).
  - Totalement indépendant du MCP Marketing (`https://www.golfissa.com/mcp`) : fonction Netlify séparée, secret séparé (`TASKS_MCP_TOKEN`), OAuth 2.1 séparé (`https://www.golfissa.com/api/tasks-mcp/oauth`), scope séparé (`golfissa:tasks`).
  - Un jeton du MCP Marketing est rejeté sur `/mcp-tasks` et un jeton `/mcp-tasks` est rejeté sur `/mcp`.
- **Verrouillage strict sur l’unique liste « GolFissa »** :
  - Aucun outil n’accepte de `tasklistId` ni ne liste les autres listes Google Tasks personnelles.
  - Le serveur vérifie strictement le titre exact (`GolFissa`, configurable via `GOOGLE_TASKS_LIST_TITLE`) et épingle l’identifiant unique de cette liste (verrouillage supplémentaire possible par `GOOGLE_TASKS_LIST_ID`).
  - Si `GOOGLE_TASKS_LIST_ID` pointe vers une autre liste, le serveur refuse l’accès (`list_title_mismatch`).
- **Identifiants & historique préservés** :
  - Toutes les modifications et clôtures utilisent exclusivement `PATCH` sur l’ID Google Task existant.
  - **Aucun outil de suppression (`DELETE`) ni de vidage (`clear`)** n’est exposé.
  - Les notes peuvent être enrichies via `appendNote` / `completionNote` sans jamais effacer l’historique existant.
  - **Responsables** : Google Tasks API v1 ne possédant pas de champ natif modifiable « responsable », le serveur lit et met à jour proprement une ligne structurée `Responsable : <nom>` dans les notes, sans altérer le reste du texte.
- **Anti-doublon automatique** :
  - `createTask` (et les créations en lot) vérifient les titres normalisés et la similarité lexicale avec toutes les tâches existantes de « GolFissa » et bloquent les doublons par défaut en renvoyant l’ID existant.
- **Sauvegarde & simulation obligatoires avant modification en masse** :
  - `simulateBulkTaskChanges` calcule le diff exact avant/après sans aucune écriture et délivre un jeton `planToken` à usage unique (30 min).
  - `applyBulkTaskChanges` exige `planToken` + `confirm=true` et **crée automatiquement une sauvegarde JSON complète en base Postgres** (`google_tasks_backups`) avant la première écriture Google Tasks.
  - `restoreFromBackup` permet de simuler (`dryRun=true`) puis de restaurer les champs modifiés par `PATCH` (sans jamais supprimer de tâche).
  - Chaque écriture est tracée dans `google_tasks_audit_log`.
- **Coût supplémentaire : 0 €** :
  - Hébergé sur Netlify Functions existant + Postgres existant + Google Tasks API v1 (quota gratuit de 50 000 requêtes/jour).

---

## 2. Mise en place (1 seule fois, ~10 minutes)

### Étape A — Créer un projet Google Cloud personnel dédié (0 €)

> **Pourquoi un projet dédié ?** Pour garder le projet public *GolFissa* (connexion Google des golfeurs, scopes `openid email profile` uniquement) exempt de tout scope sensible Google.

1. Ouvre [console.cloud.google.com](https://console.cloud.google.com) et crée un projet personnel nommé **`GolFissa Tasks Privé`**.
2. Va dans **API et services → Bibliothèque** → recherche **Google Tasks API** → clique sur **Activer**.
3. Configure l’écran de consentement OAuth (**Google Auth Platform → Branding / Audience**) :
   - Nom de l’application : `GolFissa Tasks Privé`
   - Adresse d’assistance & contact développeur : ton adresse Google (`contact@golfissa.com` ou ton Gmail).
   - Type d’utilisateurs : **Externe**.
   - **Important** : dans **Audience**, clique sur **Publier l’application** (*En production*). **Ne soumets pas l’application à la validation Google** (elle est strictement personnelle). Ce statut *En production* est indispensable pour éviter que Google n’expire ton jeton tous les 7 jours (limitation du mode *Testing*).
4. Crée un identifiant OAuth (**Clients → + Créer un client**) :
   - Type d’application : **Application Web** (nom : `GolFissa Tasks MCP`)
   - **URI de redirection autorisés** (exacte) :
     ```text
     https://www.golfissa.com/api/tasks-mcp/google/callback
     ```
   - Copie le **Client ID** et le **Client Secret**.

### Étape B — Poser les 3 variables secrètes dans Netlify

1. Génère une clé secrète dédiée (dans le terminal Mac) :
   ```bash
   openssl rand -hex 32
   ```
2. Dans **Netlify → Site configuration → Environment variables** (portée **Production**, cocher *Contains secret value*), ajoute :
   - `TASKS_MCP_TOKEN` = la clé générée ci-dessus (**distincte** de `MARKETING_READ_TOKEN`)
   - `GOOGLE_TASKS_CLIENT_ID` = le Client ID de l’étape A
   - `GOOGLE_TASKS_CLIENT_SECRET` = le Client Secret de l’étape A
   - *(Facultatif)* `GOOGLE_TASKS_LIST_TITLE` = `GolFissa` *(valeur par défaut déjà intégrée)*
   - *(Facultatif, après l’étape C)* `GOOGLE_TASKS_LIST_ID` = l’ID de la liste « GolFissa » affiché à l’étape C pour un double verrouillage.
3. Lance un **Trigger deploy** dans Netlify pour activer les variables.

### Étape C — Connecter la liste « GolFissa » en 1 clic

1. Ouvre **`https://www.golfissa.com/api/tasks-mcp/google/connect`** dans ton navigateur.
2. Saisis ton **mot de passe administrateur GolFissa** (ou `TASKS_MCP_TOKEN`) et clique sur **Connecter Google Tasks (liste GolFissa)**.
3. Choisis ton compte Google. Sur l’écran Google *« Application non validée »* (normal pour ton projet privé personnel), clique sur **Paramètres avancés → Accéder à GolFissa Tasks Privé**, puis autorise l’accès Google Tasks.
4. Tu reviens automatiquement sur GolFissa avec la confirmation :
   > `Connecté avec succès à la seule liste « GolFissa » (91 tâches détectées, ID …).`
   - Le `refresh_token` Google est stocké **chiffré en AES-256-GCM** en base Postgres (jamais en clair).
   - Aucune autre liste personnelle n’est mémorisée ni exposée.

### Étape D — Connecter le serveur MCP dans ChatGPT (2 minutes)

1. Dans [chatgpt.com](https://chatgpt.com) (Mode développeur déjà activé) : **Paramètres → Applications et connecteurs → + Créer / Ajouter un serveur MCP personnalisé**.
2. Remplis :
   - **Nom** : `GolFissa Google Tasks`
   - **Description** : `Gestion sécurisée de la liste Google Tasks GolFissa (lecture, création anti-doublon, mise à jour échéances/responsables, clôture, simulation & sauvegarde).`
   - **URL du serveur MCP** :
     ```text
     https://www.golfissa.com/mcp-tasks
     ```
   - **Authentification** : **OAuth** *(ne colle pas de jeton brut ; ChatGPT découvre automatiquement `/.well-known/oauth-protected-resource/mcp-tasks` et `https://www.golfissa.com/api/tasks-mcp/oauth`)*
3. Clique sur **Créer** → ChatGPT ouvre la page d’autorisation `https://www.golfissa.com/api/tasks-mcp/oauth/authorize`.
4. Saisis ton **mot de passe administrateur GolFissa** (ou `TASKS_MCP_TOKEN`) → clique sur **Autoriser (liste GolFissa)**.
5. ChatGPT revient automatiquement et active les 10 outils du serveur.

---

## 3. Outils MCP exposés (liste « GolFissa » uniquement)

| Outil | Rôle | Écriture ? |
|---|---|---|
| `listTasks` | Lit toutes les tâches de « GolFissa » (pagination complète pour les 91+ tâches, filtres statut / responsable / échéance / retard / recherche / détection de doublons). | Non (lecture) |
| `getTask` | Lit le détail complet d’une tâche par son `taskId` + ses sous-tâches. | Non (lecture) |
| `createTask` | Crée une tâche dans « GolFissa » avec garde-fou **anti-doublon** automatique. | Oui (création) |
| `updateTask` | Modifie par `PATCH` in-place titre, échéance (`AAAA-MM-JJ`), responsable, `appendNote` ou statut sans perdre ni l’ID ni l’historique. | Oui (`PATCH`) |
| `completeTask` | Clôture une tâche (`status: completed`) en gardant son ID, son historique et une note optionnelle (`completionNote`). | Oui (`PATCH`) |
| `createBackup` | Enregistre immédiatement une sauvegarde JSON complète horodatée de « GolFissa » en base Postgres. | Sauvegarde DB |
| `listBackups` | Liste les sauvegardes disponibles ou inspecte une sauvegarde (`backupId`). | Non (lecture) |
| `simulateBulkTaskChanges` | **Étape 1 obligatoire avant lot** : calcule le diff avant/après sans écrire, bloque les doublons et génère un `planToken` (30 min). | Non (dry-run) |
| `applyBulkTaskChanges` | **Étape 2** : consomme le `planToken`, crée automatiquement une sauvegarde complète en base, puis exécute le lot via `PATCH`/création. | Oui (sauvegarde + lot) |
| `restoreFromBackup` | Simule (`dryRun=true`) puis restaure par `PATCH` les tâches modifiées depuis un `backupId` (zéro suppression). | Optionnel (`PATCH`) |

> **Aucun outil `deleteTask` ni `clearCompleted` n’existe.**

---

## 4. Exemples d’usage dans ChatGPT

- **Lire les 91 tâches** :
  > Utilise `GolFissa Google Tasks` (`listTasks`) pour lire toutes les tâches existantes de la liste GolFissa et fais-moi un point par responsable et par urgence.
- **Modifier une échéance et un responsable sans toucher à l’historique** :
  > Passe la tâche `<taskId>` à l’échéance `2026-12-18`, assigne-la à `Antigravity` et ajoute en note `Validé en revue du 08/12`.
- **Modification en masse sécurisée (simulation + sauvegarde auto)** :
  > Simule avec `simulateBulkTaskChanges` le report au `2026-12-20` de toutes les tâches en retard assignées à Sami, montre-moi le tableau avant/après, et attends mon feu vert avant d’appeler `applyBulkTaskChanges`.
- **Clôturer une tâche terminée** :
  > Clôture la tâche `<taskId>` avec la note de clôture `Déployé en production le 08/12`.

---

## 5. Révocation instantanée & maintenance

- **Couper immédiatement ChatGPT (sans toucher au MCP Marketing)** : remplacer la variable `TASKS_MCP_TOKEN` dans Netlify et redéployer — tous les jetons ChatGPT et le jeton chiffré en base deviennent immédiatement invalides.
- **Déconnecter Google Tasks** : utiliser le bouton **Déconnecter Google Tasks** sur `https://www.golfissa.com/api/tasks-mcp/google/connect` et/ou révoquer l’accès dans [myaccount.google.com/permissions](https://myaccount.google.com/permissions).
- **Clients MCP techniques (Claude Code / Cursor)** : `https://www.golfissa.com/mcp-tasks` avec `Authorization: Bearer <TASKS_MCP_TOKEN>` (ou OAuth 2.1).

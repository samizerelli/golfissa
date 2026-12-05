# Firebase : notifications push Android

Gratuit (Firebase Cloud Messaging n'a pas de coût). Deux fichiers sortent de Firebase :
- `google-services.json` → dans l'app (`android/app/`, **ignoré par git**). Il identifie le projet, ce n'est pas une clé secrète
  au sens strict, mais on le garde hors du dépôt public par prudence ;
- la **clé privée du compte de service** → **secret serveur** `FCM_SERVICE_ACCOUNT` dans Netlify, jamais dans l'app ni dans git.

## 1. Créer le projet (💻 navigateur, compte Google qui possède la Play Console)
1. https://console.firebase.google.com → **Créer un projet** → nom `GolFissa`.
2. **Google Analytics : désactiver** (GolFissa n'utilise aucun outil tiers de mesure, voir la politique de confidentialité).
3. Créer le projet.

## 2. Ajouter l'app Android
1. Page d'accueil du projet → icône **Android**.
2. Nom du package : `com.golfissa.app` (exactement). Surnom : `GolFissa Android`. Le SHA-1 n'est pas nécessaire.
3. **Enregistrer l'app** → **Télécharger google-services.json**.
4. Placez le fichier dans le projet, dossier `android/app/` (à côté de `build.gradle`). Ignorez les étapes suivantes
   de l'assistant (« Ajouter le SDK ») : c'est déjà prévu dans le projet. Dites ensuite à Claude « google-services prêt ».

## 3. Clé du compte de service (pour le serveur)
1. Firebase › ⚙️ **Paramètres du projet** › onglet **Comptes de service** › **Générer une nouvelle clé privée** → un fichier
   `.json` est téléchargé. **Ne l'envoyez à personne, ne le mettez pas dans le projet.**
2. Netlify limite la taille totale des variables lues par les fonctions (environ 4 Ko). Pour rester léger, on n'en garde que
   les 3 champs utiles. Dans le **Terminal** (remplacez le chemin par celui du fichier téléchargé) :

   ```bash
   node -e 'const j=require(process.argv[1]);process.stdout.write(JSON.stringify({project_id:j.project_id,client_email:j.client_email,private_key:j.private_key}))' ~/Downloads/NOM-DU-FICHIER.json | pbcopy
   ```

   Le résultat est copié dans le presse-papiers, sans s'afficher.
3. Netlify : https://app.netlify.com/sites/golfus-app/configuration/env → **Add a variable** → clé `FCM_SERVICE_ACCOUNT`,
   cocher **Contains secret values**, coller la valeur (⌘V) pour **Production** (et les autres contextes si proposé), enregistrer.
4. **Deploys** → **Trigger deploy** → **Deploy site**. Si le déploiement échoue à cause de la taille des variables, dites-le à Claude.
5. Supprimez ensuite le fichier `.json` de Téléchargements (après l'avoir rangé dans votre gestionnaire de mots de passe).

# Clé de signature Android et fichier .aab

Google Play signe lui-même l'app publiée (**Play App Signing**, imposé pour les nouvelles apps). Vous ne créez qu'une
**clé « upload »**, qui prouve à Google que les fichiers `.aab` viennent bien de vous.
Si vous la perdez, l'app n'est pas perdue : on peut demander à Google une nouvelle clé upload. Le support prend quelques
jours, donc sauvegardez-la quand même.

**Règles** : la clé et ses mots de passe ne vont **jamais** dans git, ni dans un e-mail, ni dans une conversation.
Vous seul saisissez le mot de passe ; Claude ne le voit pas.

## 1. Créer la clé (une seule fois, 💻 Terminal du Mac)

Copiez-collez cette commande dans l'app **Terminal** :

```bash
mkdir -p ~/GolFissa-cles-android && "$(/usr/libexec/java_home -v 21)/bin/keytool" -genkeypair -v -keystore ~/GolFissa-cles-android/golfissa-upload.jks -alias golfissa-upload -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=GolFissa, O=GolFissa"
```

- Le Terminal demande un **mot de passe** deux fois (rien ne s'affiche quand vous tapez, c'est normal).
  Au moins 12 caractères. Notez-le tout de suite dans votre gestionnaire de mots de passe.
- Résultat : le fichier `~/GolFissa-cles-android/golfissa-upload.jks` (dans votre dossier personnel, hors du projet).

## 2. Sauvegarder (tout de suite)
- Copiez `golfissa-upload.jks` sur une **clé USB** rangée chez vous.
- Dans votre gestionnaire de mots de passe : une fiche « GolFissa clé Android upload » avec le mot de passe,
  l'alias `golfissa-upload`, et le fichier `.jks` en pièce jointe si le gestionnaire le permet.

## 3. Dire à la construction où est la clé (une seule fois)

Dans le dossier du projet, copiez `android/keystore.properties.example` en `android/keystore.properties`.
Ouvrez ce nouveau fichier avec TextEdit et remplissez :

```
storeFile=/Users/sami/GolFissa-cles-android/golfissa-upload.jks
storePassword=VOTRE MOT DE PASSE
keyAlias=golfissa-upload
keyPassword=LE MÊME MOT DE PASSE
```

Ce fichier est ignoré par git : il ne quitte jamais votre Mac. Dites ensuite à Claude « clé prête ».

## 4. Construire le .aab (Claude)

```bash
JAVA_HOME="$(/usr/libexec/java_home -v 21)" npm run android:bundle
```

Résultat : `android/app/build/outputs/bundle/release/app-release.aab`, à déposer dans la Play Console (Test fermé).
Pour chaque nouvelle version : augmenter `versionCode` (1, 2, 3…) et `versionName` dans `android/app/build.gradle`.

## 5. App Links (liens golfissa.com ouverts dans l'app)

Après le premier envoi du `.aab` : Play Console › **Tester et publier › Intégrité de l'application › Signature de l'application**
→ copier l'**empreinte SHA-256 du certificat de la clé de signature de l'application** et la donner à Claude. Cette empreinte
n'est pas un secret. Claude publie ensuite `public/.well-known/assetlinks.json` sur le site. Vérification :
https://www.golfissa.com/.well-known/assetlinks.json

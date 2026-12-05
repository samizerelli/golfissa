# Test fermé : 12 testeurs pendant 14 jours

Règle de Google pour un **compte développeur personnel** créé après novembre 2023 : avant de pouvoir publier en
production, l'app doit passer un **test fermé** avec **au moins 12 testeurs** qui restent inscrits **14 jours d'affilée**.
Ensuite seulement, le bouton « Demander l'accès à la production » apparaît (Google pose alors quelques questions sur le test).

## Ce qu'il faut à chaque testeur
- Un téléphone **Android** (pas un iPhone) avec le Play Store.
- Le **compte Google (Gmail)** utilisé sur ce téléphone : c'est cette adresse qu'il faut ajouter à la liste.

## Étapes (c'est vous qui les faites dans la Play Console)
1. Play Console › GolFissa › **Tester › Test fermé** › « Créer un canal » (ou utiliser le canal « Alpha » proposé).
2. Onglet **Testeurs** › « Créer une liste d'adresses e-mail » › nom : `Testeurs GolFissa` › coller les adresses Gmail
   (une par ligne) › Enregistrer. Cochez la liste.
3. Toujours dans **Testeurs**, renseignez « Adresse e-mail ou URL de commentaires » : `contact@golfissa.com`.
4. Onglet **Versions** › « Créer une version » › déposer `app-release.aab` (fourni par Claude) › notes de version
   (ci-dessous) › « Examiner la version » › « Lancer le déploiement ». Le premier examen de Google peut prendre quelques jours.
5. Une fois la version disponible, copiez le **lien d'inscription** (onglet Testeurs, « Rejoindre sur le Web ») et
   envoyez-le aux testeurs avec le message ci-dessous.
6. Comptez **14 jours à partir du moment où 12 testeurs sont inscrits**. Un testeur qui se désinscrit remet le compteur en
   danger : demandez-leur de garder l'app installée et de l'ouvrir de temps en temps.

Gardez 2 ou 3 testeurs de réserve (15 au total, par exemple) au cas où quelqu'un abandonne.

## Notes de version (test fermé)

```
<fr-FR>
Première version Android de GolFissa : recherche des golfs proches, tarifs comparés, fiches golf, amis et invitations.
</fr-FR>
<en-GB>
First Android release of GolFissa: nearby golf courses, compared green fees, course pages, friends and invitations.
</en-GB>
<es-ES>
Primera versión Android de GolFissa: campos cercanos, tarifas comparadas, fichas de campo, amigos e invitaciones.
</es-ES>
```

## Message à envoyer aux testeurs (depuis contact@golfissa.com)

**Objet** : Tester GolFissa sur Android (2 minutes, 14 jours)

```
Bonjour,

Merci d'accepter de tester GolFissa, l'app qui trouve les golfs autour de vous et compare leurs vrais tarifs.

1. Sur votre téléphone Android, ouvrez ce lien avec le même compte Google que celui de votre Play Store :
   [LIEN D'INSCRIPTION]
2. Touchez « Devenir testeur », puis « Télécharger sur Google Play » et installez l'app.
3. Gardez l'app installée pendant au moins 14 jours et ouvrez-la de temps en temps (Google l'exige avant la publication).

Une remarque, un bug ? Répondez simplement à cet e-mail.

Merci beaucoup !
Sami — GolFissa
```

Version anglaise :

```
Hello,

Thank you for testing GolFissa, the app that finds golf courses near you and compares their real green fees.

1. On your Android phone, open this link with the same Google account as your Play Store:
   [SIGN-UP LINK]
2. Tap "Become a tester", then "Download it on Google Play" and install the app.
3. Please keep the app installed for at least 14 days and open it now and then (Google requires this before release).

Any comment or bug? Just reply to this email.

Many thanks!
Sami — GolFissa
```

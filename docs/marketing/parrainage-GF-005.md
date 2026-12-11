# GF-005 — Programme de parrainage GolFissa

Programme fixé par Sami et aligné sur la [faisabilité GF-007 v2 du 11/12/2026](../coordination/GF-007-faisabilite-parrainage.md). Conditions FR, EN et ES soumises à la validation de Sami avant publication.

| Palier | Nouveaux utilisateurs validés | Avantage |
|---|---:|---|
| Parrain | 10 | 3 mois de Premium offerts |
| Ambassadeur | 100 | 12 mois (à confirmer) de Premium offerts |

**Premium est à venir.** Tout droit acquis avant son lancement est automatiquement crédité au compte du parrain et reste en attente d’activation jusqu’au lancement de Premium. Les mois offerts commencent à l’activation de l’avantage.

## Cahier des charges fonctionnel

| Parcours | Comportement attendu |
|---|---|
| Partage | Le parrain connecté dispose d’un lien personnel au format `https://www.golfissa.com/r/{CODE}`, d’un QR code qui ouvre ce lien et d’un code à transmettre. |
| Inscription | Sur le web, le lien préremplit le champ « Code parrain ». Après une installation via l’App Store ou Google Play, le filleul saisit le code dans ce champ à l’inscription. Le champ est facultatif. |
| Validation | Un nouveau compte attribué à un parrain est validé si son adresse e-mail est vérifiée et si son titulaire effectue au moins une recherche réelle de golf sur GolFissa dans les 30 jours suivant la création du compte. |
| Comptage | Le serveur ne rattache chaque compte qu’à un parrain et ne le compte qu’une fois, même en cas de recherches répétées ou de requêtes simultanées. Le tableau distingue les filleuls en attente des filleuls validés. Seuls les validés comptent pour les paliers. |
| Anti-fraude | Bloquer les doublons, l’auto-parrainage (même compte ou même appareil) et les adresses e-mail jetables. Appliquer le plafond quotidien de validations par parrain et la revue manuelle dans l’admin au-delà du seuil retenu. Les valeurs opérationnelles restent à confirmer par Antigravity. |
| Tableau individuel | Afficher lien, code, QR code, nombres de filleuls en attente et validés, palier atteint et droits acquis. Afficher des totaux sans noms ni adresses e-mail de filleuls. |
| Attribution | Créditer automatiquement le droit au franchissement du palier sur la base des validations, sans double crédit du même palier. Au lancement de Premium, prévoir l’activation directe sur le web et la mise à disposition du code d’offre d’abonnement sur iOS ou du code promotionnel sur Android. Afficher l’état réel du droit et, le cas échéant, l’action d’utilisation du code. |
| Confidentialité | Prévoir la mise à jour des textes de confidentialité dans les cinq langues comme indiqué dans GF-007 v2. |

**Point à trancher par Sami avant publication** — Sami doit arbitrer entre 12 et 15 mois au palier Ambassadeur et confirmer le traitement des 3 mois déjà acquis au palier Parrain. Les textes qui promettent une récompense restent en brouillon jusqu’à sa décision.

## Conditions du programme

### Français

Partagez votre lien personnel ou votre QR code GolFissa. Si la personne invitée installe l’app depuis l’App Store ou Google Play, transmettez-lui votre code pour qu’elle le saisisse dans le champ « Code parrain » à l’inscription.

Un nouvel utilisateur est comptabilisé s’il crée un nouveau compte GolFissa rattaché à votre code, vérifie son adresse e-mail et effectue au moins une recherche réelle de golf sur GolFissa dans les 30 jours suivant la création du compte. Chaque compte éligible est compté une seule fois et pour un seul parrain. L’auto-parrainage, les doublons et les comptes créés avec une adresse e-mail jetable sont exclus.

Le palier **Parrain** donne droit à **3 mois de Premium offerts** pour **10 nouveaux utilisateurs validés**. Au palier **Ambassadeur**, l’avantage proposé est de **12 mois (à confirmer) de Premium offerts** pour **100 nouveaux utilisateurs validés**.

Premium n’est pas encore lancé. Lorsque vous atteignez un palier, votre droit est automatiquement crédité à votre compte. Il est activé à partir du lancement de Premium. Sur iOS et Android, utilisez le code d’offre ou le code promotionnel fourni pour activer votre avantage. La durée offerte commence à l’activation. En cas de fraude, GolFissa peut annuler les parrainages concernés et retirer les avantages obtenus grâce à ces parrainages.

### English

Share your personal GolFissa link or QR code. If someone you invite installs the app from the App Store or Google Play, give them your code to enter in the “Referral code” field when they sign up.

A new user counts towards your total if they create a new GolFissa account linked to your code, verify their email address and make at least one genuine golf search on GolFissa within 30 days of creating the account. Each eligible account counts once and can be linked to only one referrer. Self-referrals, duplicate accounts and accounts created with disposable email addresses are excluded.

The **Referrer** tier gives you **3 free months of Premium** for **10 verified new users**. The proposed **Ambassador** reward is **12 months (to be confirmed) of free Premium** for **100 verified new users**.

Premium has yet to launch. When you reach a tier, the reward is automatically credited to your account. It is activated from the launch of Premium. On iOS and Android, redeem the offer or promo code provided to activate your reward. Your free period starts when the reward is activated. In cases of fraud, GolFissa may invalidate the referrals involved and withdraw any rewards earned through them.

### Español

Comparte tu enlace personal o tu código QR de GolFissa. Si la persona invitada instala la app desde App Store o Google Play, dale tu código para que lo introduzca en el campo «Código de invitación» al registrarse.

Un nuevo usuario cuenta si crea una cuenta nueva de GolFissa vinculada a tu código, verifica su correo electrónico y hace al menos una búsqueda real de golf en GolFissa en los 30 días siguientes a la creación de la cuenta. Cada cuenta elegible se contabiliza una sola vez y se atribuye a una sola persona que invita. Se excluyen las invitaciones a uno mismo, las cuentas duplicadas y las creadas con un correo electrónico desechable.

El nivel **Padrino** te da **3 meses gratis de Premium** por **10 nuevos usuarios validados**. La recompensa propuesta para el nivel **Embajador** es de **12 meses (por confirmar) de Premium gratis** por **100 nuevos usuarios validados**.

Premium aún no se ha lanzado. Al alcanzar un nivel, la recompensa se acredita automáticamente en tu cuenta. Se activa a partir del lanzamiento de Premium. En iOS y Android, canjea el código de oferta o el código promocional que te facilitemos para activar tu recompensa. El periodo gratuito empieza al activarla. En caso de fraude, GolFissa puede invalidar las invitaciones afectadas y retirar las recompensas obtenidas a través de ellas.

## Textes d’interface

Les valeurs entre accolades sont renseignées par l’application. Afficher la mention sur le lancement tant que Premium est à venir. Pour les droits crédités avant le lancement, remplacer l’état d’attente par l’action d’utilisation du code sur mobile ou par l’état actif une fois l’activation confirmée.

| Emplacement | FR | EN | ES |
|---|---|---|---|
| Titre | Mon parrainage | My referrals | Mis invitaciones |
| Lien | Mon lien de parrainage | My referral link | Mi enlace de invitación |
| Action lien | Copier le lien | Copy link | Copiar enlace |
| Code | Mon code parrain | My referral code | Mi código de invitación |
| QR, libellé et texte accessible | QR code de mon lien de parrainage | QR code for my referral link | Código QR de mi enlace de invitación |
| Action de partage | Partager mon lien et mon QR code | Share my link and QR code | Compartir mi enlace y mi código QR |
| Compteurs | Filleuls en attente · {nombre} / Filleuls validés · {nombre} | Pending referrals · {nombre} / Verified referrals · {nombre} | Invitaciones pendientes · {nombre} / Invitaciones validadas · {nombre} |
| Qualification | Un filleul est validé après avoir créé un compte avec votre code, vérifié son e-mail et effectué une recherche réelle de golf dans les 30 jours suivant l’inscription. | A referral is verified once your invitee signs up with your code, verifies their email and makes a genuine golf search within 30 days of signing up. | Una invitación se valida cuando la persona se registra con tu código, verifica su correo y hace una búsqueda real de golf en los 30 días siguientes al registro. |
| Paliers | Parrain · 10 validés · 3 mois offerts / Ambassadeur · 100 validés · 12 mois (à confirmer) offerts | Referrer · 10 verified · 3 months free / Ambassador · 100 verified · 12 months (to be confirmed) free | Padrino · 10 validados · 3 meses gratis / Embajador · 100 validados · 12 meses (por confirmar) gratis |
| Progression | Palier atteint · {palier} / Aucun palier atteint | Tier reached · {palier} / No tier reached yet | Nivel alcanzado · {palier} / Aún no has alcanzado un nivel |
| Droits | Avantages Premium acquis / Aucun avantage acquis | Premium rewards earned / No rewards earned yet | Recompensas Premium obtenidas / Aún no tienes recompensas |
| Premium à venir | Premium n’est pas encore lancé. Vos mois offerts sont crédités à votre compte et seront disponibles à partir du lancement. | Premium has yet to launch. Your free months are credited to your account and will be available from launch. | Premium aún no se ha lanzado. Tus meses gratis se acreditan en tu cuenta y estarán disponibles a partir del lanzamiento. |
| Droit crédité avant lancement | {durée} offerts · En attente du lancement de Premium | {durée} free · Available when Premium launches | {durée} gratis · Disponibles cuando se lance Premium |
| Action mobile au lancement | Utiliser mon code Premium | Redeem my Premium code | Canjear mi código Premium |
| Droit activé | Avantage Premium actif | Premium reward active | Recompensa Premium activa |
| Lien vers les conditions | Conditions du programme | Referral programme terms | Condiciones del programa |
| Champ à l’inscription | Code parrain (facultatif) | Referral code (optional) | Código de invitación (opcional) |
| Aide à l’inscription | Quelqu’un vous a invité ? Saisissez son code. | Were you invited? Enter their code. | ¿Te han invitado? Introduce su código. |
| Code invalide | Ce code parrain est invalide. Vérifiez-le ou poursuivez sans code. | This referral code is invalid. Check it or continue without a code. | Este código de invitación no es válido. Revísalo o continúa sin código. |

### Message de partage avec le QR code

Joindre le QR code qui ouvre le lien personnel. Le texte contient aussi le lien et le code pour rester utilisable quand le canal de partage transmet uniquement du texte.

**FR**

Je t’invite à découvrir GolFissa pour chercher et comparer des parcours de golf. Scanne le QR code ou ouvre mon lien {lien}. Si tu installes l’app depuis l’App Store ou Google Play, saisis {code} dans le champ « Code parrain » à l’inscription.

**EN**

Try GolFissa to find and compare golf courses. Scan the QR code or open my link {lien}. If you install the app from the App Store or Google Play, enter {code} in the “Referral code” field when you sign up.

**ES**

Prueba GolFissa para buscar y comparar campos de golf. Escanea el código QR o abre mi enlace {lien}. Si instalas la app desde App Store o Google Play, introduce {code} en el campo «Código de invitación» al registrarte.

## Recette fonctionnelle

| Cas | Résultat attendu |
|---|---|
| Ouverture du lien ou du QR code sur le web | Même destination web et même code prérempli à l’inscription. |
| Installation depuis une boutique | Le code saisi à l’inscription rattache le compte au bon parrain. |
| Compte créé avec code, e-mail à vérifier ou recherche manquante | Filleul en attente. Aucun progrès vers le palier avant validation. |
| Compte rattaché et vérifié, recherche réelle dans les 30 jours suivant la création | Une seule validation. Les recherches répétées et requêtes concurrentes de validation n’ajoutent aucun comptage. |
| Recherche après la fenêtre, compte existant, doublon, auto-parrainage ou e-mail jetable | Aucune validation. Un même compte ne peut être compté pour deux parrains. |
| Plafond ou seuil de contrôle atteint | Le plafond prévu s’applique et les cas qui franchissent le seuil prévu passent en revue admin. |
| Franchissement d’un palier avant le lancement de Premium | Crédit automatique du droit correspondant, une seule fois. Le tableau indique que le droit attend le lancement de Premium. |
| Lancement de Premium | Activation directe sur le web et mise à disposition du code correspondant sur iOS et Android. La période offerte commence à l’activation. |
| Fraude confirmée | Les parrainages frauduleux sont invalidés et les avantages obtenus grâce à eux peuvent être retirés. |
| Consultation du tableau | Le parrain connecté voit ses agrégats, son palier et ses droits. Aucun nom ni e-mail de filleul n’est affiché. |

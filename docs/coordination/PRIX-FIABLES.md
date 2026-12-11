# Programme « prix fiables » (décision de Sami, 11/12/2026)

Objectif : afficher le maximum de prix corrects pour la date et l'horaire choisis, **légalement** (robots.txt respecté, User-Agent `GolFissa/1.0`, jamais de compte, jamais de faux compte, jamais de prix réservé aux membres).

## Les 3 niveaux d'affichage (partout : liste, fiche, tri « Prix », badge « le moins cher »)
- 🟢 **Prix en direct** : lu dans le moteur de réservation public du club pour la date et l'horaire choisis. Libellé : « 72 € · vérifié à HH:MM sur le site du club ». Cache 15 min.
- ⚪ **Grille officielle du club** : période ET plage horaire (semaine / week-end / Twilight) couvrent le choix. Libellé : « Tarif officiel du club pour cette date ».
- 🔘 **Indicatif (gris)** : tout le reste (prix « dès » des plateformes, hors période). Libellé : « ≈ dès X € · indicatif · relevé le JJ/MM ». Exclu du tri « Prix » et du badge.
- Aucun prix : « Prix sur le site ».

## Les 4 chantiers
| # | Chantier | Responsable | Échéance |
|---|---|---|---|
| 1 | Connecteurs « moteurs de réservation publics » : Golfmanager d'abord (voir inventaire), puis les suivants | Antigravity (code), Claude (inventaire et contrôle) | Golfmanager : 18/12 |
| 1b | Inventaire mondial des moteurs de réservation des 405 clubs à prix | Claude | 20/12 |
| 2 | Programmes partenaires / API de prix des plateformes et des éditeurs (greenfee365, Leading Courses, GolfNow, TeeOne, Golfmanager…) : candidatures et e-mails | Codex (rédaction), Sami (envoi depuis contact@golfissa.com) | 16/12 |
| 3 | Grilles officielles : relecture mensuelle automatique des pages de tarifs, structuration semaine / week-end / Twilight | Claude (données), Antigravity (tâche planifiée, lecture seule) | 31/12 |
| 4 | Espace club gratuit (le club met ses tarifs à jour) + e-mails aux clubs sans prix public | Antigravity (espace, plus tard), Codex (e-mails), Sami (envoi) | e-mails : 20/12 ; espace : janvier 2027 |
| KPI | **Part des prix affichés 🟢 ou ⚪**, chaque semaine, dans l'admin (Statistiques) et dans le snapshot / `/mcp` de Codex. Détail par zone (Marbella ⊂ Costa del Sol ⊂ Espagne ⊂ Monde) et par niveau | Antigravity | avec le connecteur Golfmanager |

## Règles du connecteur (non négociables)
- Seulement si robots.txt l'autorise pour `GolFissa/1.0` et si le prix se lit **sans compte**. Vérifier aussi les mentions légales de l'éditeur ; au moindre doute, on demande l'accord (chantier 2).
- Une lecture par recherche d'un golfeur (à la demande), cache 15 min, pas d'aspiration en masse, délai entre deux appels vers un même hôte.
- Ignorer les tarifs `onlyMembers: true` et `onlyPackage: true` (Golfmanager) : jamais affichés.
- En cas d'erreur ou de délai > 3 s : on retombe sur ⚪ ou 🔘, sans bloquer la page.
- Prix dans la devise du club, jamais converti.

## Inventaire Marbella (Claude, 11/12/2026) — 42 golfs à moins de 35 km
Résumé : **TeeOne 18 lignes = 17 golfs distincts (El Chaparral en double, à dédoublonner par Claude)**, **Golfmanager 6**, moteur propre 2 (Miraflores, Río Real), sans lien de réservation connu 16 (dont La Quinta, sur `open.imaster.golf`).

Constats :
- **Golfmanager** (`*.golfmanager.com/consumer/ebookings`) : pas de robots.txt (aucune restriction), page publique sans compte. Le navigateur appelle `/ebookings/init.api?idResourceType=1&start=AAAA-MM-JJTHH:MM:SS`, qui renvoie pour chaque créneau le prix exact, le nombre de places et les drapeaux `onlyMembers` / `onlyPackage`. Exemple La Cala, 11/12 08:20 : Campo Asia 72 €, buggy partagé inclus (tarif dynamique 08:00–08:59). → **Connecteur possible tout de suite** (sous réserve des mentions légales de Golfmanager).
- **TeeOne** (`open.teeone.golf`) : robots.txt interdit `/en/*/*` (sauf portal, calendario, torneos). Les pages `/es/.../disponibilidad` ne sont pas citées, mais l'intention de l'éditeur est claire : **on ne lit pas sans accord**. → Demande d'accès officielle à TeeOne (chantier 2) : un seul accord débloquerait 17 golfs ici (+ La Quinta via iMaster, ancienne marque de TeeOne).
- **open.imaster.golf** (La Quinta) : robots.txt autorise tout (`search=yes`). À examiner.
- Miraflores, Río Real : pas de robots.txt ; à examiner.

| Golf | id | Distance | Moteur |
|---|---|---|---|
| Higuerón Marbella Golf Resort | `osm-r3299714` | 6.2 km | TeeOne |
| Santa María Golf & Country Club | `osm-w172443763` | 10.2 km | TeeOne |
| Los Naranjos Golf Club | `osm-r3299800` | 8.6 km | TeeOne |
| Santa Clara Golf Club Marbella | `osm-r3299716` | 4.6 km | TeeOne |
| Atalaya Golf & Country Club | `osm-r3300476` | 12.7 km | TeeOne |
| Real Club de Golf Guadalmina | `osm-r3300481` | 11.4 km | aucun lien de réservation connu |
| La Cala Resort | `osm-r3308721` | 14.7 km | Golfmanager |
| Calanova Golf Club | `osm-r16378288` | 15.7 km | TeeOne |
| El Chaparral Golf Club | `osm-w172432255` | 19.7 km | TeeOne |
| La Noria Golf & Resort | `osm-r5450006` | 17.6 km | aucun lien de réservation connu |
| Cerrado del Águila Golf | `osm-w172433462` | 19.5 km | aucun lien de réservation connu |
| Santana Golf & Country Club | `osm-w171834521` | 17.3 km | TeeOne |
| Los Arqueros Golf & Country Club | `osm-w1586170252` | 11.6 km | TeeOne |
| Flamingos Golf (Villa Padierna) | `osm-w139728265` | 15.8 km | TeeOne |
| Alferini Golf (Villa Padierna) | `osm-r3300452` | 15.3 km | TeeOne |
| Tramores Golf (Villa Padierna) | `osm-w244108926` | 14.9 km | TeeOne |
| Miraflores Golf | `osm-r2297099` | 16.1 km | propre (https://reservas72.miraflores-golf.com/) |
| Río Real Golf | `osm-r3299743` | 3.4 km | propre (https://reservas-golf.rioreal.com/reserva) |
| El Higueral Golf | `osm-w186098955` | 12.6 km | Golfmanager |
| El Paraíso Golf Club | `osm-w147409088` | 14.1 km | TeeOne |
| Alhaurín Golf | `osm-r3308783` | 19.1 km | Golfmanager |
| Real Club de Golf Las Brisas | `osm-w97671239` | 7.7 km | TeeOne |
| Club de Golf Aloha | `osm-r1402560` | 7.0 km | aucun lien de réservation connu |
| Cabopino Golf | `osm-w172434912` | 12.9 km | Golfmanager |
| La Quinta Golf & Country Club | `osm-r3301126` | 10.7 km | aucun lien de réservation connu |
| Magna Marbella Golf | `osm-w97681590` | 8.6 km | aucun lien de réservation connu |
| Greenlife Golf Marbella | `osm-w172444896` | 9.2 km | aucun lien de réservation connu |
| Marbella Club Golf Resort | `osm-w139728266` | 15.9 km | aucun lien de réservation connu |
| El Chaparral Golf Club | `osm-r22001041` | 19.5 km | TeeOne |
| Lauro Golf | `osm-w213412144` | 27.6 km | aucun lien de réservation connu |
| Valle Romano Golf & Resort | `osm-r3299672` | 29.4 km | Golfmanager |
| Golf Torrequebrada | `osm-r1170115` | 30.9 km | TeeOne |
| Estepona Golf | `osm-w244048306` | 31.4 km | TeeOne |
| Doña Julia Golf Club | `osm-r2523808` | 34.3 km | TeeOne |
| Golf La Dama de Noche | `osm-r3299762` | 6.0 km | aucun lien de réservation connu |
| El Soto Golf | `osm-w170785539` | 12.9 km | aucun lien de réservation connu |
| El Campanario Golf Course | `osm-w244109824` | 13.1 km | aucun lien de réservation connu |
| La Siesta Golf Calahonda | `osm-r16364140` | 14.2 km | aucun lien de réservation connu |
| Club de Golf El Coto de la Serena | `osm-w188317272` | 17.6 km | aucun lien de réservation connu |
| La Resina Golf & Country Club | `osm-r3299682` | 17.9 km | aucun lien de réservation connu |
| Azata Golf | `osm-w1155438104` | 30.1 km | Golfmanager |
| La Zagaleta — Old Course | `osm-w244158078` | 13.3 km | aucun lien de réservation connu |

## Inventaire mondial (Claude, 11/12/2026) — 1 712 fiches vérifiées, 913 avec lien de réservation
| Moteur | Golfs | robots.txt pour `GolFissa/1.0` | Décision |
|---|---|---|---|
| TeeItUp (Kenna / GolfNow), `*.teeitup.com` + `*.teeitup.golf` | 484 | autorise tout (`search=yes`) | Connecteur n° 2 après Golfmanager. Vérifier aussi le robots.txt de l'hôte d'API appelé par la page (autre domaine) et les conditions d'utilisation |
| club V1 (`*.clubv1.com`) | 89 | pas de robots.txt lisible | à examiner (souvent des sites de club, pas un moteur) |
| Golfmanager | 73 | pas de robots.txt | **Connecteur n° 1** (prix exact par créneau, sans compte) |
| TeeOne (`open.teeone.golf`) | 51 | interdit les pages profondes | **Sur accord uniquement** (chantier 2) |
| Chronogolf / Lightspeed | 44 | interdit `/reservations/` et `/private_api/` | **Sur accord uniquement** (chantier 2) |
| CPS Golf (`*.cps.golf`) | 16 | autorise tout | à examiner |
| Teesnap | 13 | à vérifier | à examiner |
| BRS Golf | 12 | autorise tout | à examiner |
| Autres (moteurs propres) | ~60 | au cas par cas | plus tard |

Priorité : Golfmanager (73) → TeeItUp (484) → accords TeeOne et Chronogolf (95). Ensemble : ~700 golfs potentiellement 🟢.

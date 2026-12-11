/**
 * Couverture des prix par région (rapport administrateur) : combien de golfs ont un prix relevé,
 * un lien de réservation, et un moteur relié en temps réel. Calculé sur la base en ligne (fiches relevées
 * et fiches modifiées dans /admin), jamais estimé.
 */
import { db } from '../db/index.ts';
import { haversineKm } from '../lib/geo.ts';
import { hasGreenFeeInJson, loadUnifiedGolfCatalog } from '../lib/golfMetrics.ts';
import { priceGaps, type PriceGap } from '../lib/priceGaps.ts';
import { recordFunnelSnapshot } from '../lib/funnelHistory.ts';
import { buildPriceReliabilityReport, type PriceReliabilityReport } from '../lib/priceReliability.ts';
import { worldSummary } from '../db/worldGolfs.ts';
import { AUTO_KEY_PREFIX } from './golfs.ts';
import { isLiveBookingUrl, isLiveGolfmanagerHost } from './availability.ts';

interface Zone {
  name: string;
  country: string;
  /** Rectangle géographique ; absent pour une zone « pays entier » (rattachement par code pays ISO) */
  box?: [minLat: number, maxLat: number, minLon: number, maxLon: number];
  /** Golfs recensés par OpenStreetMap dans la zone (scripts/zone-count.mts, comptés au OSM_SURVEY_DATE ; un golf compte dans la première zone qui le contient) */
  osmGolfs?: number;
  /** Zone transfrontalière : le rectangle prend aussi les golfs des pays voisins (ex. Genève + Annecy) */
  crossBorder?: boolean;
  /** Destination ciblée pas encore (ou peu) relevée : affichée même sans fiche */
  target?: boolean;
}

/** Date du comptage OpenStreetMap des zones (osmGolfs) */
export const OSM_SURVEY_DATE = '2026-12-04';

/** Golfs OSM hors zones suivies (repli si la table `world_golfs` n'est pas encore importée) */
const OTHER_OSM_GOLFS = 8517;

/** Zones suivies (la première qui contient le golf l'emporte) */
export const ZONES: Zone[] = [
  { name: 'Abu Dhabi', country: 'AE', box: [23.5, 25.2, 51.5, 54.9], osmGolfs: 7 },
  { name: 'Dubaï / Sharjah', country: 'AE', box: [24.6, 25.8, 54.9, 56.5], osmGolfs: 19 },
  { name: 'Miami', country: 'US', box: [25, 27, -81, -79], osmGolfs: 176 },
  { name: 'Austin', country: 'US', box: [29, 31.5, -99, -97], osmGolfs: 117 },
  { name: 'Genève / Léman / Annecy', country: 'CH', box: [45.7, 46.8, 5.5, 7.2], osmGolfs: 47, crossBorder: true },
  { name: 'Gand / Flandres', country: 'BE', box: [50.5, 51.8, 2.5, 4.5], osmGolfs: 64 },
  { name: 'Irlande (île entière)', country: 'IE', box: [51.4, 55.4, -10.6, -5.4], osmGolfs: 423, target: true, crossBorder: true },
  { name: 'Écosse', country: 'GB', box: [54.6, 58.8, -7.7, -1.6], osmGolfs: 624, target: true },
  { name: 'Angleterre / Pays de Galles', country: 'GB', box: [49.8, 55.2, -5.8, 1.8], osmGolfs: 2103, target: true },
  { name: 'Costa del Sol / Andalousie', country: 'ES', box: [36, 37.6, -6.6, -3.3], osmGolfs: 93 },
  { name: 'Majorque', country: 'ES', box: [39.2, 40.0, 2.3, 3.5], osmGolfs: 20, target: true },
  { name: 'Algarve', country: 'PT', box: [36.9, 37.5, -9.0, -7.39], osmGolfs: 41, target: true },
  { name: 'Îles Canaries', country: 'ES', box: [27.5, 29.5, -18.5, -13.3], osmGolfs: 27, target: true },
  { name: 'Maroc', country: 'MA', box: [27.5, 36.0, -13.5, -1.0], osmGolfs: 40, target: true },
  { name: 'Portugal (Lisbonne / Porto / Madère)', country: 'PT', box: [32.4, 42.2, -17.5, -6.2], osmGolfs: 64, target: true },
  { name: 'Costa Blanca', country: 'ES', box: [37.8, 38.95, -1.2, 0.25], osmGolfs: 35, target: true },
  { name: 'Espagne (Madrid / Murcie / Nord)', country: 'ES', box: [36.0, 42.6, -9.4, 3.4], osmGolfs: 198, target: true },
  { name: 'Espagne (Pays Basque / Galice / Asturies)', country: 'ES', box: [42.6, 43.8, -9.4, -1.78], osmGolfs: 63, target: true },
  { name: 'France', country: 'FR', box: [42.3, 51.2, -5.2, 8.3], osmGolfs: 934, target: true },
  { name: 'France', country: 'FR', box: [41.3, 43.1, 8.5, 9.6], osmGolfs: 934 },
  { name: 'Italie', country: 'IT', box: [36.6, 47.1, 6.6, 18.6], osmGolfs: 352, target: true },
  // Danemark avant la Suède, découpé pour laisser à la Suède la côte du Kattegat (Göteborg, Halland) et la Scanie
  { name: 'Danemark', country: 'DK', box: [54.55, 57.8, 8.0, 11.3], osmGolfs: 191, target: true }, // Jutland, Læsø, Anholt
  { name: 'Danemark', country: 'DK', box: [54.55, 55.95, 10.0, 12.69] }, // Fionie, Seeland, Copenhague, Lolland-Falster (sans l'île suédoise de Ven)
  { name: 'Danemark', country: 'DK', box: [55.95, 56.15, 11.0, 12.63] }, // Seeland nord (Helsingør), sans Helsingborg
  { name: 'Danemark', country: 'DK', box: [54.95, 55.35, 14.6, 15.25] }, // Bornholm
  { name: 'Suède', country: 'SE', box: [55.3, 69.1, 11.0, 24.2], osmGolfs: 453, target: true },
  // Rectangles approximatifs : ils ne servent que pour un golf de pays inconnu (le rapport passe le pays du golf,
  // et un rectangle n'accepte que les golfs de son propre pays)
  { name: 'Norvège', country: 'NO', box: [57.9, 71.2, 4.5, 31.1] },
  { name: 'Finlande', country: 'FI', box: [59.7, 70.1, 20.5, 31.6] },
  { name: 'Autriche', country: 'AT', box: [46.37, 49.02, 9.53, 17.17] },
  { name: 'Pays-Bas', country: 'NL', box: [50.75, 53.6, 3.35, 7.1] },
  { name: 'Belek', country: 'TR', box: [36.7, 37.0, 30.6, 31.5], osmGolfs: 12, target: true },
  { name: 'Floride', country: 'US', box: [24.4, 31.0, -87.7, -80.0], osmGolfs: 708, target: true },
  { name: 'Arizona', country: 'US', box: [31.3, 37.0, -114.8, -109.0], osmGolfs: 369, target: true },
  { name: 'Californie', country: 'US', box: [32.5, 42.0, -124.5, -115.6], osmGolfs: 932, target: true },
  { name: 'Nevada / Las Vegas', country: 'US', box: [35.0, 42.0, -115.6, -114.0], osmGolfs: 54, target: true },
  { name: 'Hawaï', country: 'US', box: [18.8, 22.4, -160.4, -154.7], osmGolfs: 83, target: true },
  { name: 'Carolines (NC / SC)', country: 'US', box: [32.0, 36.6, -83.4, -75.4], osmGolfs: 748, target: true },
  { name: 'Géorgie', country: 'US', box: [30.7, 35.0, -85.6, -80.8], osmGolfs: 221, target: true },
  { name: 'Texas', country: 'US', box: [25.8, 36.5, -106.7, -93.5], osmGolfs: 743, target: true },
  { name: 'Canada', country: 'CA', box: [49.0, 60.0, -141.0, -52.6], osmGolfs: 1450, target: true },
  { name: 'Canada', country: 'CA', box: [48.39, 49.0, -125.0, -123.25], osmGolfs: 1450 },
  { name: 'Canada', country: 'CA', box: [42.85, 45.2, -81.1, -79.05], osmGolfs: 1450 },
  { name: 'Canada', country: 'CA', box: [45.2, 49.0, -80.5, -71.0], osmGolfs: 1450 },
  { name: 'Canada', country: 'CA', box: [45.0, 49.0, -66.9, -52.6], osmGolfs: 1450 },
  { name: 'États-Unis — Côte Est', country: 'US', box: [36.6, 45.2, -80.6, -66.9], osmGolfs: 2897, target: true },
  { name: 'États-Unis — Midwest & Sud', country: 'US', box: [29.0, 49.0, -102.0, -80.5], osmGolfs: 4943, target: true },
  { name: 'États-Unis — Ouest & Rocheuses', country: 'US', box: [37.0, 49.0, -125.0, -102.0], osmGolfs: 1037, target: true },
  { name: 'Australie', country: 'AU', box: [-44.0, -10.5, 113.0, 154.0], osmGolfs: 1424, target: true },
  { name: 'Île Maurice', country: 'MU', box: [-20.6, -19.9, 57.2, 57.9], osmGolfs: 15, target: true },
  { name: 'Thaïlande', country: 'TH', box: [5.6, 20.5, 97.3, 105.7], osmGolfs: 214, target: true },
  // Pays entiers (rattachés par code pays, après les zones géographiques ci-dessus)
  { name: 'Japon', country: 'JP', target: true },
  { name: 'Allemagne', country: 'DE', target: true },
  { name: 'Corée du Sud', country: 'KR', target: true },
  { name: 'Suède', country: 'SE', target: true },
  { name: 'Nouvelle-Zélande', country: 'NZ', target: true },
  { name: 'Chine', country: 'CN', target: true },
  { name: 'Argentine', country: 'AR', target: true },
  { name: 'Afrique du Sud', country: 'ZA', box: [-35.0, -22.0, 16.4, 33.0], target: true },
  { name: 'Pays-Bas', country: 'NL', target: true },
  { name: 'Danemark', country: 'DK', target: true },
  { name: 'Autriche', country: 'AT', target: true },
  { name: 'Mexique', country: 'MX', target: true },
  { name: 'Malaisie', country: 'MY', target: true },
  { name: 'Norvège', country: 'NO', target: true },
  { name: 'Finlande', country: 'FI', target: true },
  { name: 'Indonésie', country: 'ID', target: true },
  { name: 'Suisse (hors Léman)', country: 'CH', target: true },
  { name: 'Tchéquie', country: 'CZ', target: true },
  { name: 'Philippines', country: 'PH', target: true },
  { name: 'Inde', country: 'IN', target: true },
  { name: 'Belgique (hors Flandres)', country: 'BE', target: true },
  { name: 'Chili', country: 'CL', target: true },
  { name: 'Myanmar', country: 'MM', target: true },
  { name: 'Taïwan', country: 'TW', target: true },
  { name: 'Islande', country: 'IS', target: true },
  { name: 'Brésil', country: 'BR', target: true },
  { name: 'Pologne', country: 'PL', target: true },
  { name: 'Viêt Nam', country: 'VN', target: true },
  { name: 'Égypte', country: 'EG', target: true },
  { name: 'Kenya', country: 'KE', target: true },
  { name: 'Hongrie', country: 'HU', target: true },
  { name: 'Slovaquie', country: 'SK', target: true },
  { name: 'Slovénie', country: 'SI', target: true },
  { name: 'Grèce', country: 'GR', target: true },
  { name: 'Chypre', country: 'CY', target: true },
  { name: 'Croatie', country: 'HR', target: true },
  { name: 'Lettonie', country: 'LV', target: true },
  { name: 'Estonie', country: 'EE', target: true },
  { name: 'Lituanie', country: 'LT', target: true },
  { name: 'Colombie', country: 'CO', target: true },
  { name: 'Uruguay', country: 'UY', target: true },
  { name: 'Pérou', country: 'PE', target: true },
  { name: 'Costa Rica', country: 'CR', target: true },
  { name: 'République dominicaine', country: 'DO', target: true },
  { name: 'Jamaïque', country: 'JM', target: true },
  { name: 'Bahamas', country: 'BS', target: true },
  { name: 'Barbade', country: 'BB', target: true },
  { name: 'Porto Rico', country: 'PR', target: true },
  { name: 'Pakistan', country: 'PK', target: true },
  { name: 'Russie', country: 'RU', target: true },
  { name: 'Zimbabwe', country: 'ZW', target: true },
  { name: 'Venezuela', country: 'VE', target: true },
  { name: 'Nigeria', country: 'NG', target: true },
  { name: 'Singapour', country: 'SG', target: true },
  { name: 'Zambie', country: 'ZM', target: true },
  { name: 'Turquie (hors Belek)', country: 'TR', target: true },
  { name: 'Namibie', country: 'NA', target: true },
  { name: 'Ghana', country: 'GH', target: true },
  { name: 'Arabie saoudite', country: 'SA', target: true },
  { name: 'Roumanie', country: 'RO', target: true },
  { name: 'Bulgarie', country: 'BG', target: true },
  { name: 'Tunisie', country: 'TN', target: true },
  { name: 'Panama', country: 'PA', target: true },
  { name: 'Équateur', country: 'EC', target: true },
  { name: 'Luxembourg', country: 'LU', target: true },
  { name: 'Monténégro', country: 'ME', target: true },
  { name: 'Serbie', country: 'RS', target: true },
  { name: 'Ukraine', country: 'UA', target: true },
  // Repli : golfs d'un pays déjà suivi mais hors des rectangles ci-dessus (ex. Alaska, Tasmanie, Sicile)
  { name: 'États-Unis — autres États', country: 'US' },
  { name: 'Canada — autres provinces', country: 'CA' },
  { name: 'Australie — autres États', country: 'AU' },
  { name: 'Royaume-Uni — autres', country: 'GB' },
  { name: 'Espagne — autres', country: 'ES' },
  { name: 'Italie — autres', country: 'IT' },
  { name: 'France — autres', country: 'FR' },
  { name: 'Portugal — autres', country: 'PT' },
];

/** Moteurs de réservation reconnus d'après l'adresse du lien « Réserver » (le premier qui correspond l'emporte) */
const ENGINE_DEFS: { id: string; label: string; live?: boolean; match: (host: string) => boolean }[] = [
  { id: 'golfmanager', label: 'Golfmanager (temps réel)', live: true, match: isLiveGolfmanagerHost },
  { id: 'golfmanager_eu', label: 'Golfmanager eu./uk. (robots interdits)', match: (h) => /^(?:eu\d*|uk\d*|us\d*)\.golfmanager\.com$/.test(h) },
  { id: 'teeone', label: 'TeeOne', match: (h) => h.endsWith('teeone.golf') },
  { id: 'imaster', label: 'iMaster', match: (h) => h.endsWith('imaster.golf') },
  { id: 'chronogolf', label: 'Chronogolf (Lightspeed)', match: (h) => /(^|\.)chronogolf\.(com|fr|ca|co\.uk)$/.test(h) },
  { id: 'teeitup', label: 'TeeItUp (temps réel)', live: true, match: (h) => /(^|\.)teeitup\.(com|golf)$/.test(h) },
  { id: 'golfnow', label: 'GolfNow / TeeOff', match: (h) => h.endsWith('golfnow.com') || h.endsWith('teeoff.com') },
  { id: 'quick18', label: 'Quick18', match: (h) => h.endsWith('quick18.com') },
  { id: 'ezlinks', label: 'EZLinks', match: (h) => h.endsWith('ezlinks.com') },
  { id: 'foreup', label: 'foreUP', match: (h) => h.endsWith('foreupsoftware.com') },
  { id: 'brs', label: 'BRS Golf (accord requis / robots interdits)', match: (h) => h.endsWith('brsgolf.com') },
  { id: 'intelligentgolf', label: 'IntelligentGolf (accord requis / robots interdits)', match: (h) => /^[a-z0-9][a-z0-9-]*\.intelligentgolf\.co\.uk$/i.test(h) && h !== 'www.intelligentgolf.co.uk' },
  { id: 'clubv1', label: 'ClubV1 (temps réel)', live: true, match: (h) => /^[a-z0-9][a-z0-9-]*\.hub\.clubv1\.com$/i.test(h) },
  { id: 'cps', label: 'Club Prophet (CPS)', match: (h) => h.endsWith('cps.golf') },
  { id: 'pccaddie', label: 'PC Caddie', match: (h) => h.endsWith('pccaddie.net') || h.endsWith('pccaddie.de') },
  { id: 'teesnap', label: 'TeeSnap', match: (h) => h.endsWith('teesnap.net') },
  { id: 'clubcaddie', label: 'Club Caddie', match: (h) => h.endsWith('clubcaddie.com') },
  { id: 'miclub', label: 'MiClub', match: (h) => h.endsWith('miclub.com.au') },
  { id: 'golfbox', label: 'GolfBox', match: (h) => /(^|\.)golfbox\.(dk|no|se)$/.test(h) },
  { id: 'membersports', label: 'MemberSports', match: (h) => h.endsWith('membersports.com') },
  { id: 'tenfore', label: 'TenFore', match: (h) => h.endsWith('tenfore.golf') },
  { id: 'sweetspot', label: 'Sweetspot', match: (h) => h.endsWith('sweetspot.io') },
  { id: 'nexxchange', label: 'Nexxchange', match: (h) => h.endsWith('nexxchange.com') },
  { id: 'primagolf', label: 'PrimaGolf', match: (h) => h.endsWith('prima.golf') || h.endsWith('primagolf.com') },
  { id: 'netgolf', label: 'NetGolf', match: (h) => h.endsWith('reservations-golf.fr') || h.endsWith('netgolf.fr') },
  { id: 'ontee', label: 'OnTee', match: (h) => h.endsWith('ontee.com') },
  { id: 'ciogolf', label: 'CIO Golf', match: (h) => h.endsWith('cio.golf') || h.endsWith('campogolf.de') },
  { id: 'albatros', label: 'Albatros', match: (h) => /(^|\.)albatros(?:-golf|-services)?\.de$/.test(h) },
  { id: 'teeon', label: 'Tee-On', match: (h) => h.endsWith('tee-on.com') || h.endsWith('teeon.com') },
  { id: 'dotgolf', label: 'DotGolf', match: (h) => /(^|\.)dotgolf\.co\.(nz|uk)$/.test(h) || h === 'www.golf.co.nz' || h === 'golf.co.nz' },
  { id: 'onegolf', label: 'OneGolf', match: (h) => h.endsWith('onegolf.com.au') },
  { id: 'egolf4u', label: 'E-Golf4U', match: (h) => h.endsWith('egolf4u.nl') },
  { id: 'intogolf', label: 'IntoGolf', match: (h) => h.endsWith('intogolf.nl') },
  { id: 'nexgolf', label: 'NexGolf', match: (h) => h.endsWith('nexgolf.fi') },
  { id: 'rakutengora', label: 'Rakuten GORA', match: (h) => h.endsWith('gora.golf.rakuten.co.jp') },
  { id: 'gdo', label: 'GDO', match: (h) => h === 'reserve.golfdigest.co.jp' },
  { id: 'teetime_cz', label: 'TeeTime.cz', match: (h) => /(^|\.)teetime\.cz$/.test(h) },
  { id: 'deemples', label: 'Deemples', match: (h) => /(^|\.)deemples\.com$/.test(h) },
  { id: 'clubmaster', label: 'ClubMaster (ZA)', match: (h) => /(^|\.)(clubmaster|handicaps|teeoff)\.co\.za$/.test(h) },
  { id: 'golflan', label: 'Golflan / BookMyTee', match: (h) => /(^|\.)(golflan|bookmytee)\.com$/.test(h) },
  { id: 'smartscore', label: 'SmartScore / XGOLF', match: (h) => /(^|\.)(smartscore\.kr|xgolf\.com)$/.test(h) },
  { id: 'golfisto', label: 'Golfisto', match: (h) => /(^|\.)golfisto\.pl$/.test(h) },
  { id: 'golfback', label: 'GolfBack', match: (h) => h.endsWith('golfback.com') },
  { id: 'chelsea', label: 'Chelsea Reservations', match: (h) => h.endsWith('chelseareservations.com') },
  { id: 'golfswitch', label: 'GolfSwitch', match: (h) => h.endsWith('golfswitch.com') },
  { id: 'rioreal', label: 'Río Real (moteur propre)', match: (h) => h === 'reservas-golf.rioreal.com' },
  { id: 'club_engine', label: 'Moteur propre du club', match: (h) => /^(book|booking|bookings|reservas?\d*|tee-?times?|teetime)\./.test(h) },
  { id: 'website', label: 'Site du club (sans moteur)', match: () => true },
];
/** Plateformes de réservation dont un prix est relevé dans les fiches */
const PLATFORM_DEFS = [
  { id: 'greenfee365', label: 'greenfee365' },
  { id: 'leadingcourses', label: 'Leading Courses' },
  { id: 'golfscape', label: 'Golfscape' },
  { id: 'golfnow', label: 'GolfNow (plateforme)' },
];

export type LiveEngine = string;

export function engineOf(url: string | null): LiveEngine {
  if (!url) return 'none';
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return 'website';
  }
  return ENGINE_DEFS.find((e) => e.match(host))!.id;
}

/** Zone d'un golf : d'abord les rectangles géographiques, puis la zone « pays entier » de son code pays */
export function zoneOf(lat: number, lon: number, country?: string | null): Zone | null {
  return (
    // Un rectangle ne prend que les golfs de son pays (le rectangle « France » ne doit pas absorber l'Allemagne ou la Suisse),
    // sauf zone transfrontalière ou pays inconnu
    ZONES.find(
      (z) =>
        z.box &&
        lat >= z.box[0] &&
        lat <= z.box[1] &&
        lon >= z.box[2] &&
        lon <= z.box[3] &&
        (z.crossBorder || !country || z.country === country.toUpperCase()),
    ) ??
    (country ? ZONES.find((z) => !z.box && z.country === country.toUpperCase()) : undefined) ??
    null
  );
}

export interface CoverageRegion {
  name: string;
  country: string;
  golfs: number;
  /** Prix affiché : relevé (grille officielle, moteur du club, plateforme) ou lu en temps réel */
  withPrice: number;
  /** Prix relevé à la main (grille, moteur du club ou plateforme), hors temps réel seul */
  manualPrice: number;
  officialGrid: number;
  clubOnline: number;
  platform: number;
  bookingLink: number;
  /** Prix et créneaux du jour lus en direct sur le moteur du club */
  live: number;
  /** Golfs par moteur de réservation (identifiant de ENGINE_DEFS, ou « none » sans lien) */
  engines: Record<string, number>;
  /** Golfs dont une offre de la plateforme est relevée */
  platforms: Record<string, number>;
  oldestUpdate: string | null;
  newestUpdate: string | null;
  /** Golfs recensés par OpenStreetMap dans la zone (null : zone non comptée) */
  osmGolfs: number | null;
  /** Fiches dont le dernier relevé date de plus de 6 mois */
  stale: number;
  /** Golfs joignables : téléphone, e-mail ou site connu (répertoire mondial), ou fiche avec infos de réservation */
  contactable: number;
}

export interface CoverageCountry {
  country: string;
  worldGolfs: number;
  withWebsite: number;
  /** Golfs joignables (téléphone, e-mail ou site), fiches comprises */
  contactable: number;
  golfs: number;
  withPrice: number;
  live: number;
}

export interface CoverageReport {
  generatedAt: string;
  totals: { golfs: number; withPrice: number; bookingLink: number; live: number; regions: number; stale: number };
  regions: CoverageRegion[];
  /** Répertoire mondial en base (`world_golfs`) et ventilation pays par pays */
  world: { golfs: number; countries: number; withWebsite: number; updatedAt: string | null };
  /** Golfs joignables au total (téléphone, e-mail ou site, fiches comprises) */
  contactable: number;
  countries: CoverageCountry[];
  osmSurveyDate: string;
  engineDefs: { id: string; label: string; live: boolean }[];
  platformDefs: { id: string; label: string }[];
  /** Relevés automatiques sur les sites officiels (golfs hors fiches relevées) encore en cache */
  autoScans: { scanned: number; withPrice: number };
  /** Clubs vérifiés sans tarif ni fermeture connue pour un jour des 60 prochains jours (à relever chaque mois) */
  priceGaps: PriceGap[];
  /** KPI hebdomadaire « prix fiables » (🟢 en direct + ⚪ tarif officiel du club par zone et par niveau) */
  priceReliability: PriceReliabilityReport;
}

const STALE_DAYS = 183;

export async function coverageReport(opts?: {
  recordSnapshot?: 'recalculate' | 'world_sync' | 'scheduled' | 'auto' | false;
}): Promise<CoverageReport> {
  const [golfs, worldEnriched, worldRows, world, unifiedCatalog] = await Promise.all([
    db.all<{ id: string; lat: number | null; lon: number | null; booking_url: string | null; offers: string; price_updated_at: string | null; grid: number; world_country: string | null}>(
      `SELECT g.id, g.lat, g.lon, g.booking_url, g.offers, g.price_updated_at, w.country AS world_country,
              (SELECT COUNT(*)::int FROM prices p WHERE p.golf_id = g.id AND p.category IN ('green_fee_18', 'green_fee_9', 'twilight') AND p.amount > 0) AS grid
       FROM golfs g
       LEFT JOIN world_golfs w ON w.id = g.id
       WHERE g.is_demo = 0 AND g.lat IS NOT NULL AND g.lon IS NOT NULL`,
    ),
    db.all<{ id: string; lat: number; lon: number; country: string | null; booking_url: string | null; price_updated_at: string | null; prices: string }>(
      `SELECT w.id, w.lat, w.lon, w.country, w.booking_url, w.price_updated_at, w.prices
       FROM world_golfs w
       WHERE (w.booking_url IS NOT NULL OR (w.prices IS NOT NULL AND w.prices <> '[]' AND w.prices <> ''))
         AND NOT EXISTS (SELECT 1 FROM golfs g WHERE g.id = w.id AND g.is_demo = 0)`,
    ),
    db.all<{ country: string; total: number; with_site: number }>(
      `SELECT country, COUNT(*)::int AS total, COUNT(*) FILTER (WHERE website IS NOT NULL)::int AS with_site
       FROM world_golfs WHERE country IS NOT NULL GROUP BY country`,
    ),
    worldSummary(),
    loadUnifiedGolfCatalog((lat, lon) => zoneOf(lat, lon, null)?.country ?? null),
  ]);
  const priceReliability = await buildPriceReliabilityReport(unifiedCatalog.courses, { persist: true });
  const staleBefore = new Date(Date.now() - STALE_DAYS * 86_400_000).toISOString().slice(0, 10);
  const byName = new Map<string, CoverageRegion>();
  const byCountry = new Map<string, CoverageCountry>();
  for (const wr of worldRows) {
    byCountry.set(wr.country, { country: wr.country, worldGolfs: wr.total, withWebsite: wr.with_site, contactable: 0, golfs: 0, withPrice: 0, live: 0 });
  }
  const empty = (z: Zone | null): CoverageRegion => ({
    name: z?.name ?? 'Autres (hors zones suivies)',
    country: z?.country ?? '',
    golfs: 0,
    withPrice: 0,
    manualPrice: 0,
    officialGrid: 0,
    clubOnline: 0,
    platform: 0,
    bookingLink: 0,
    live: 0,
    engines: {},
    platforms: {},
    oldestUpdate: null,
    newestUpdate: null,
    osmGolfs: z?.osmGolfs ?? OTHER_OSM_GOLFS,
    stale: 0,
    contactable: 0,
  });
  // Destinations ciblées : présentes dans le rapport même sans fiche (couverture 0 %)
  for (const z of ZONES) if (z.target) byName.set(z.name, empty(z));

  /** Golfs comptés dans une région (fiches + répertoire enrichi) : déjà joignables, à ne pas recompter */
  const countedIds = new Set<string>();
  /** Fiches curatées sans ID osm-* (ex. curated-*) : évite de recompter leur homologue OSM (≤ 450 m) dans contactable */
  const nonOsmPending: { lat: number; lon: number; matched: boolean }[] = [];
  const countEntry = (e: {
    id: string;
    lat: number;
    lon: number;
    bookingUrl: string | null;
    offers: { platform?: string; amount?: number | null }[];
    priceUpdatedAt: string | null;
    hasGrid: boolean;
    worldCountry: string | null;
  }) => {
    const z = zoneOf(e.lat, e.lon, e.worldCountry);
    const name = z?.name ?? 'Autres (hors zones suivies)';
    const r = byName.get(name) ?? empty(z);
    byName.set(name, r);
    const grid = e.hasGrid;
    const online = e.offers.some((o) => o.platform === 'club_online' && o.amount != null && o.amount > 0);
    const plat = e.offers.some((o) => o.platform !== 'club_online' && o.amount != null && o.amount > 0);
    const engine = engineOf(e.bookingUrl);
    const isLive = isLiveBookingUrl(e.bookingUrl);
    const hasPrice = grid || online || plat || isLive;
    r.golfs++;
    r.contactable++;
    countedIds.add(e.id);
    if (!e.id.startsWith('osm-')) nonOsmPending.push({ lat: e.lat, lon: e.lon, matched: false });
    if (grid) r.officialGrid++;
    if (online) r.clubOnline++;
    if (plat) r.platform++;
    // Prix affiché : relevé (grille, moteur du club, plateforme) ou lu en direct sur le moteur du club
    if (hasPrice) r.withPrice++;
    if (grid || online || plat) r.manualPrice++;
    if (e.bookingUrl) r.bookingLink++;
    if (isLive) r.live++;
    r.engines[engine] = (r.engines[engine] ?? 0) + 1;
    for (const p of new Set(e.offers.filter((o) => o.platform && o.platform !== 'club_online').map((o) => o.platform!))) r.platforms[p] = (r.platforms[p] ?? 0) + 1;
    const d = e.priceUpdatedAt?.slice(0, 10) ?? null;
    if (d) {
      if (!r.oldestUpdate || d < r.oldestUpdate) r.oldestUpdate = d;
      if (!r.newestUpdate || d > r.newestUpdate) r.newestUpdate = d;
    }
    if ((grid || online || plat) && (!d || d < staleBefore)) r.stale++;

    const cc = e.worldCountry || z?.country || null;
    if (cc) {
      const c = byCountry.get(cc) ?? { country: cc, worldGolfs: 0, withWebsite: 0, contactable: 0, golfs: 0, withPrice: 0, live: 0 };
      c.golfs++;
      c.contactable++;
      if (hasPrice) c.withPrice++;
      if (isLive) c.live++;
      byCountry.set(cc, c);
    }
  };

  for (const g of golfs) {
    let offers: { platform?: string; amount?: number | null }[] = [];
    try {
      offers = JSON.parse(g.offers || '[]');
    } catch {
      /* fiche sans offres lisibles */
    }
    countEntry({
      id: g.id,
      lat: g.lat!,
      lon: g.lon!,
      bookingUrl: g.booking_url,
      offers,
      priceUpdatedAt: g.price_updated_at,
      hasGrid: g.grid > 0,
      worldCountry: g.world_country,
    });
  }
  for (const w of worldEnriched) {
    const hasGrid = hasGreenFeeInJson(w.prices);
    if (!hasGrid && !w.booking_url) continue;
    countEntry({
      id: w.id,
      lat: Number(w.lat),
      lon: Number(w.lon),
      bookingUrl: w.booking_url,
      offers: [],
      priceUpdatedAt: w.price_updated_at,
      hasGrid,
      worldCountry: w.country,
    });
  }
  // Si le répertoire mondial complet est synchronisé en base, on recompte exactement chaque zone depuis world_golfs
  if (world.golfs >= 1000) {
    const allCoords = await db.all<{ id: string; lat: number; lon: number; country: string | null; reachable: boolean }>(
      `SELECT id, lat, lon, country,
              (NULLIF(phone, '') IS NOT NULL OR NULLIF(email, '') IS NOT NULL OR NULLIF(website, '') IS NOT NULL) AS reachable
       FROM world_golfs`,
    );
    const zoneTotals = new Map<string, number>();
    for (const c of allCoords) {
      const z = zoneOf(Number(c.lat), Number(c.lon), c.country);
      const zName = z?.name ?? 'Autres (hors zones suivies)';
      zoneTotals.set(zName, (zoneTotals.get(zName) ?? 0) + 1);
      // Joignable d'après le répertoire mondial, sans fiche déjà comptée (ni homologue d'une fiche curated-* à ≤ 450 m)
      if (c.reachable && !countedIds.has(c.id)) {
        const lat = Number(c.lat);
        const lon = Number(c.lon);
        const dup = nonOsmPending.find(
          (p) => !p.matched && Math.abs(p.lat - lat) < 0.006 && Math.abs(p.lon - lon) < 0.01 && haversineKm(p.lat, p.lon, lat, lon) <= 0.45,
        );
        if (dup) {
          dup.matched = true;
          continue;
        }
        const r = byName.get(zName) ?? empty(z);
        byName.set(zName, r);
        r.contactable++;
        const cc = c.country || z?.country || null;
        if (cc) {
          const row = byCountry.get(cc) ?? { country: cc, worldGolfs: 0, withWebsite: 0, contactable: 0, golfs: 0, withPrice: 0, live: 0 };
          row.contactable++;
          byCountry.set(cc, row);
        }
      }
    }
    for (const r of byName.values()) {
      const n = zoneTotals.get(r.name);
      if (n != null && n > 0) r.osmGolfs = Math.max(n, r.golfs, r.contactable);
    }
  } else {
    for (const r of byName.values()) {
      if (r.osmGolfs != null) r.osmGolfs = Math.max(r.osmGolfs, r.golfs, r.contactable);
    }
  }
  const regions = [...byName.values()].sort(
    (a, b) => Number(a.country === '') - Number(b.country === '') || (b.osmGolfs ?? 0) - (a.osmGolfs ?? 0) || b.golfs - a.golfs,
  );
  const countries = [...byCountry.values()].sort((a, b) => Math.max(b.worldGolfs, b.golfs) - Math.max(a.worldGolfs, a.golfs) || b.golfs - a.golfs);
  const sum = (k: 'golfs' | 'withPrice' | 'bookingLink' | 'live' | 'stale' | 'contactable') => regions.reduce((s, r) => s + r[k], 0);

  const auto = await db.get<{ scanned: number; priced: number }>(
    `SELECT COUNT(*)::int AS scanned, COUNT(*) FILTER (WHERE value NOT LIKE '%"prices":[]%')::int AS priced
     FROM api_cache WHERE key LIKE ? AND expires_at > ?`,
    `${AUTO_KEY_PREFIX}%`,
    Date.now(),
  );

  const report: CoverageReport = {
    generatedAt: new Date().toISOString(),
    totals: { golfs: sum('golfs'), withPrice: sum('withPrice'), bookingLink: sum('bookingLink'), live: sum('live'), stale: sum('stale'), regions: regions.filter((r) => r.country && r.golfs > 0).length },
    world,
    contactable: sum('contactable'),
    countries,
    osmSurveyDate: OSM_SURVEY_DATE,
    engineDefs: [...ENGINE_DEFS.map((e) => ({ id: e.id, label: e.label, live: !!e.live })), { id: 'none', label: 'Aucun lien', live: false }],
    platformDefs: PLATFORM_DEFS,
    regions,
    autoScans: { scanned: auto?.scanned ?? 0, withPrice: auto?.priced ?? 0 },
    priceGaps: priceGaps(),
    priceReliability,
  };

  if (opts?.recordSnapshot !== false) {
    await recordFunnelSnapshot(
      report,
      unifiedCatalog.courses,
      (lat, lon, cc) => zoneOf(lat, lon, cc)?.name ?? 'Autres (hors zones suivies)',
      opts?.recordSnapshot || 'auto',
    ).catch(() => undefined);
  }

  return report;
}

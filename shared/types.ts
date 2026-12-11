// Types partagés entre le serveur et le client.

/** Devises des tarifs, toujours affichés tels que publiés par le club ou la plateforme (jamais convertis) */
export const CURRENCIES = [
  'EUR',
  'CHF',
  'USD',
  'GBP',
  'CAD',
  'AUD',
  'NZD',
  'SEK',
  'NOK',
  'DKK',
  'ZAR',
  'JPY',
  'KRW',
  'MXN',
  'AED',
  'MAD',
  'THB',
  'MUR',
  'CZK',
  'PLN',
  'HUF',
  'CNY',
  'INR',
  'IDR',
  'MYR',
  'PHP',
  'VND',
  'TWD',
  'BRL',
  'ARS',
  'CLP',
] as const;
export type Currency = (typeof CURRENCIES)[number];

export const RADII_KM = [10, 25, 50, 100] as const;
export type RadiusKm = (typeof RADII_KM)[number];

/** verified = confirmé par l'administrateur ; indicative = à confirmer ; unknown = aucune donnée */
export type PriceReliability = 'verified' | 'indicative' | 'unknown';

export const PRICE_CATEGORIES = [
  'green_fee_18',
  'green_fee_9',
  'twilight',
  'buggy',
  'club_rental',
  'trolley',
  'range_balls',
  'lesson',
] as const;
export type PriceCategory = (typeof PRICE_CATEGORIES)[number];

export type Season = 'low' | 'high' | 'all';
export type DayType = 'weekday' | 'weekend' | 'all';

export interface PriceRow {
  category: PriceCategory;
  season: Season;
  dayType: DayType;
  amount: number;
  currency: Currency;
  note?: string | null;
  /** Tranche horaire de départ à laquelle s'applique ce tarif (HH:MM), ex. twilight dès 14:00 */
  fromTime?: string | null;
  toTime?: string | null;
  /** Période de validité dans l'année (MM-JJ, bornes incluses ; peut chevaucher le 1er janvier), ex. 09-28 → 11-15 */
  fromDate?: string | null;
  toDate?: string | null;
}

/** Canaux de réservation comparés : site du club (tarif officiel / remisé en ligne) et plateformes */
export const BOOKING_PLATFORMS = ['club_online', 'greenfee365', 'leadingcourses', 'golfscape', 'golfnow'] as const;
export type BookingPlatform = (typeof BOOKING_PLATFORMS)[number];

/**
 * Prix relevé sur un canal de réservation pour une date donnée (observedFor), « à partir de », par joueur.
 * Pas de prix (amount null) = canal disponible, prix à consulter sur la plateforme.
 */
export interface BookingOffer {
  platform: BookingPlatform;
  /**
   * greenfee365 : identifiant de la fiche (greenfee365.com/golf-course/<ref>) ;
   * leadingcourses, golfscape, golfnow : chemin de la page du golf sur la plateforme (après le nom de domaine) ;
   * club_online : non utilisé
   */
  ref?: string | null;
  amount: number | null;
  currency: Currency;
  observedFor: string | null;
  /** Période de validité connue dans l'année (MM-JJ, bornes incluses), si l'offre couvre une période datée */
  fromDate?: string | null;
  toDate?: string | null;
  /** Marqué explicitement comme indicatif (non vérifié pour un créneau précis) */
  indicative?: boolean;
  note?: string | null;
}

/**
 * Disponibilité des départs pour le jour, le créneau et le nombre de joueurs choisis.
 * unknown = le moteur de réservation du golf ne la publie pas (le golf reste proposé).
 */
export type AvailabilitySource = 'golfmanager' | 'teeitup' | 'brsgolf' | 'intelligentgolf' | 'clubv1' | 'gora';
export type Availability =
  | {
      status: 'available';
      source: AvailabilitySource;
      count: number;
      first: string;
      /** Heure de départ connue seulement à l'heure près (« 7時台 » chez Rakuten GORA) */
      firstApprox?: boolean;
      minPrice: number | null;
      currency?: Currency;
      /** Horodatage ISO de la vérification en direct sur le moteur du club (affiché « vérifié à HH:MM ») */
      checkedAt?: string;
      /** Page de réservation de la plateforme (Rakuten GORA) : seul lien proposé pour ce prix */
      bookUrl?: string;
    }
  | { status: 'full'; source: AvailabilitySource; count: number; /** Premier créneau libre ce jour-là hors de la plage demandée (HH:MM) */ nextSlot?: string }
  | { status: 'unknown'; source: null };

export const SERVICE_KEYS = ['clubRental', 'drivingRange', 'restaurant', 'buggy', 'proShop', 'lessons'] as const;
export type ServiceKey = (typeof SERVICE_KEYS)[number];
/** true = disponible, false = absent, null/undefined = inconnu */
export type Services = Partial<Record<ServiceKey, boolean | null>>;

export type Difficulty = 'easy' | 'medium' | 'hard';

export interface Course {
  name: string;
  holes: number | null;
  par: number | null;
  lengthM: number | null;
  difficulty: Difficulty | null;
}

export interface Localized {
  fr?: string;
  en?: string;
  es?: string;
  de?: string;
  nl?: string;
}

export interface Rating {
  average: number;
  count: number;
  /** Source publique si aucun avis GolFissa (ex. "Leading Courses") */
  source?: string | null;
}

/** Prix payé partagé par un ou plusieurs golfeurs (daté et sourcé, utilisé uniquement en complément sans tarif officiel). */
export interface CommunityPrice {
  amount: number;
  currency: Currency;
  holes: 9 | 18;
  /** Date de la partie (YYYY-MM-DD) */
  playedOn: string;
  /** Nombre de retours récents agrégés (médiane dès 3 retours) */
  reports: number;
}

export interface GolfSummary {
  id: string;
  name: string;
  lat: number;
  lon: number;
  /** Distance à vol d'oiseau depuis le point de recherche (absente sur la fiche seule) */
  distanceKm?: number;
  holes: number | null;
  par: number | null;
  photo: string | null;
  phone: string | null;
  /** E-mail public du club (pour réserver quand il n'y a pas de réservation en ligne) */
  email?: string | null;
  website: string | null;
  bookingUrl: string | null;
  pricingUrl: string | null;
  address: string | null;
  /** Horaires au format OSM opening_hours (ex. "Mo-Su 08:00-19:00") */
  openingHours: string | null;
  rating: Rating | null;
  prices: PriceRow[];
  priceReliability: PriceReliability;
  priceUpdatedAt: string | null;
  /** Mois de haute saison, 1 = janvier */
  highSeasonMonths: number[];
  offers: BookingOffer[];
  services: Services;
  isDemo: boolean;
  /** Le golf a été complété/corrigé dans la base locale */
  curated: boolean;
  /** « members » : club privé réservé aux membres, d'après le site officiel du club (null = public ou inconnu) */
  access?: GolfAccess | null;
  /** Page du site officiel du club qui l'indique */
  accessSource?: string | null;
  /** Prix payé récemment partagé par un ou plusieurs golfeurs (daté, sans valeur officielle) */
  communityPrice?: CommunityPrice | null;
  /** Périodes de l'année (MM-JJ, bornes incluses) où le club n'accueille pas les visiteurs, d'après son site officiel */
  visitorClosed?: VisitorClosure[];
}

export interface VisitorClosure {
  fromDate: string;
  toDate: string;
  /** Précision du club, ex. « Membres uniquement » */
  note?: string | null;
}

export type GolfAccess = 'members';

export interface Review {
  id: number;
  author: string;
  rating: number;
  comment: string;
  createdAt: string;
}

export interface GolfDetail extends GolfSummary {
  description: Localized;
  photos: string[];
  courses: Course[];
  email: string | null;
  reviews: Review[];
  osmUrl: string | null;
}

export interface GolfsResponse {
  golfs: GolfSummary[];
  /** true si les données OSM viennent d'un cache expiré faute de serveur disponible */
  stale: boolean;
  /** true si aucune source OSM n'a répondu (seules les données locales sont présentes) */
  osmUnavailable: boolean;
}

export interface TravelInfo {
  id: string;
  durationMin: number | null;
  distanceKm: number | null;
  /** true = estimation (pas de service d'itinéraire disponible) */
  estimated: boolean;
}

export interface PlaceSuggestion {
  label: string;
  sublabel: string;
  lat: number;
  lon: number;
  kind: string;
}

export interface RatesResponse {
  base: 'EUR';
  date: string | null;
  /** Une devise sans taux disponible (ex. dirham marocain si la source est injoignable) n'est simplement pas comparée */
  rates: Partial<Record<Currency, number>>;
}

/** Données éditables via l'administration */
export interface GolfEditable {
  id: string;
  name: string | null;
  lat: number | null;
  lon: number | null;
  isDemo: boolean;
  holes: number | null;
  par: number | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  bookingUrl: string | null;
  pricingUrl: string | null;
  address: string | null;
  openingHours: string | null;
  description: Localized;
  photos: string[];
  courses: Course[];
  services: Services;
  priceReliability: PriceReliability;
  priceUpdatedAt: string | null;
  highSeasonMonths: number[];
  offers: BookingOffer[];
  prices: PriceRow[];
  /** Note publique relevée sur le web (sur 5, ex. Leading Courses) utilisée tant qu'aucun avis GolFissa n'existe */
  webRating?: number | null;
  webRatingSource?: string | null;
  /** Club privé réservé aux membres : uniquement si le site officiel du club l'indique */
  access?: GolfAccess | null;
  accessSource?: string | null;
}

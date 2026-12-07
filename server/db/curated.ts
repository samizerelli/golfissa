/**
 * Fiches relevées à la main sur les sites officiels des golfs (tarifs publics, horaires, coordonnées).
 *
 * - Chaque montant provient d'une page publique du golf (pricingUrl) consultée à la date priceUpdatedAt ;
 *   aucune réservation n'a été effectuée. Les tarifs restent « indicatifs » : ils changent selon la saison.
 * - Ce qui n'est pas publié reste vide (affiché « Non communiqué ») : rien n'est estimé.
 * - Import automatique au démarrage (local et en ligne) quand CURATED_VERSION change. Une fiche modifiée
 *   ensuite dans /admin est conservée jusqu'à la prochaine version de ce fichier.
 */
import type { BookingOffer, GolfEditable, PriceRow, VisitorClosure } from '../../shared/types.ts';
import { db } from './index.ts';
import { CURATED_GOLFS } from './curatedData.ts';

export type CuratedGolf = Partial<Omit<GolfEditable, 'prices' | 'offers'>> & {
  offers?: (Omit<BookingOffer, 'currency' | 'amount' | 'observedFor'> & Partial<Pick<BookingOffer, 'currency' | 'amount' | 'observedFor'>>)[];
  id: string;
  name: string;
  lat: number;
  lon: number;
  prices?: (Omit<PriceRow, 'currency' | 'season' | 'dayType'> & Partial<Pick<PriceRow, 'currency' | 'season' | 'dayType'>>)[];
  /** Fermetures saisonnières aux visiteurs (site officiel) ; lues directement depuis ces données, sans colonne en base */
  visitorClosed?: VisitorClosure[];
};

const KEY = 'curated:version';

function version() {
  // Empreinte du contenu : toute modification des données déclenche un nouvel import
  const s = JSON.stringify(CURATED_GOLFS);
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return `v${(h >>> 0).toString(36)}`;
}

let done: Promise<void> | null = null;

interface ExistingGolfRow {
  id: string;
  name: string | null;
  lat: number | null;
  lon: number | null;
  is_demo: number;
  holes: number | null;
  par: number | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  booking_url: string | null;
  pricing_url: string | null;
  address: string | null;
  opening_hours: string | null;
  description: string | null;
  photos: string | null;
  courses: string | null;
  services: string | null;
  price_reliability: string | null;
  price_updated_at: string | null;
  high_season_months: string | null;
  offers: string | null;
  web_rating: number | null;
  web_rating_source: string | null;
  access: string | null;
  access_source: string | null;
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** À appeler au démarrage, une fois la base prête. Sans effet si la version est déjà importée. */
export function importCurated() {
  done ??= (async () => {
    const v = version();
    const cur = await db.get<{ value: string }>('SELECT value FROM api_cache WHERE key = ?', KEY);
    if (cur?.value === v) return;

    // 1 seule requête pour relire les fiches existantes (conserve photos, descriptions… saisies dans /admin)
    const existingRows = await db.all<ExistingGolfRow>('SELECT * FROM golfs WHERE is_demo = 0');
    const byId = new Map(existingRows.map((r) => [r.id, r]));
    const nul = <T>(val: T | '' | undefined) => (val === '' || val === undefined ? null : val);

    const merged: GolfEditable[] = CURATED_GOLFS.map((c) => {
      const row = byId.get(c.id);
      const prev: Partial<GolfEditable> = row
        ? {
            id: row.id,
            name: row.name,
            lat: row.lat,
            lon: row.lon,
            isDemo: !!row.is_demo,
            holes: row.holes,
            par: row.par,
            phone: row.phone,
            email: row.email,
            website: row.website,
            bookingUrl: row.booking_url,
            pricingUrl: row.pricing_url,
            address: row.address,
            openingHours: row.opening_hours,
            description: parseJson(row.description, {}),
            photos: parseJson(row.photos, []),
            courses: parseJson(row.courses, []),
            services: parseJson(row.services, {}),
            priceReliability: (row.price_reliability as GolfEditable['priceReliability']) ?? 'indicative',
            priceUpdatedAt: row.price_updated_at,
            highSeasonMonths: parseJson(row.high_season_months, []),
            offers: parseJson(row.offers, []),
            webRating: row.web_rating ?? null,
            webRatingSource: row.web_rating_source ?? null,
            access: row.access === 'members' ? 'members' : null,
            accessSource: row.access_source ?? null,
          }
        : {};
      return {
        isDemo: false,
        holes: null,
        par: null,
        phone: null,
        email: null,
        website: null,
        bookingUrl: null,
        pricingUrl: null,
        address: null,
        openingHours: null,
        description: {},
        photos: [],
        courses: [],
        services: {},
        priceReliability: 'indicative',
        priceUpdatedAt: null,
        highSeasonMonths: [],
        ...prev,
        ...c,
        prices: (c.prices ?? []).map((p) => ({ currency: 'EUR', season: 'all', dayType: 'all', ...p })),
        offers: (c.offers ?? prev.offers ?? []).map((o) => ({ currency: 'EUR', amount: null, observedFor: null, ...o })),
      } as GolfEditable;
    });

    // Import groupé dans une transaction unique (quelques dizaines de requêtes au lieu de milliers)
    await db.tx(async () => {
      const GOLF_CHUNK = 120;
      const rowTuple = '(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,now())';
      for (let i = 0; i < merged.length; i += GOLF_CHUNK) {
        const chunk = merged.slice(i, i + GOLF_CHUNK);
        const params: unknown[] = [];
        for (const g of chunk) {
          params.push(
            g.id,
            nul(g.name),
            nul(g.lat),
            nul(g.lon),
            g.isDemo ? 1 : 0,
            nul(g.holes),
            nul(g.par),
            nul(g.phone),
            nul(g.email),
            nul(g.website),
            nul(g.bookingUrl),
            nul(g.pricingUrl),
            nul(g.address),
            nul(g.openingHours),
            JSON.stringify(g.description ?? {}),
            JSON.stringify(g.photos ?? []),
            JSON.stringify(g.courses ?? []),
            JSON.stringify(g.services ?? {}),
            g.priceReliability,
            nul(g.priceUpdatedAt),
            JSON.stringify(g.highSeasonMonths ?? []),
            JSON.stringify(g.offers ?? []),
            nul(g.webRating),
            nul(g.webRatingSource),
            g.access === 'members' ? 'members' : null,
            g.access === 'members' ? nul(g.accessSource) : null,
          );
        }
        await db.run(
          `INSERT INTO golfs (id, name, lat, lon, is_demo, holes, par, phone, email, website, booking_url, pricing_url, address,
             opening_hours, description, photos, courses, services, price_reliability, price_updated_at, high_season_months, offers, web_rating, web_rating_source, access, access_source, updated_at)
           VALUES ${chunk.map(() => rowTuple).join(',')}
           ON CONFLICT (id) DO UPDATE SET name=excluded.name, lat=excluded.lat, lon=excluded.lon, is_demo=excluded.is_demo,
             holes=excluded.holes, par=excluded.par, phone=excluded.phone, email=excluded.email, website=excluded.website,
             booking_url=excluded.booking_url, pricing_url=excluded.pricing_url, address=excluded.address,
             opening_hours=excluded.opening_hours, description=excluded.description, photos=excluded.photos,
             courses=excluded.courses, services=excluded.services, price_reliability=excluded.price_reliability,
             price_updated_at=excluded.price_updated_at, high_season_months=excluded.high_season_months, offers=excluded.offers,
             web_rating=excluded.web_rating, web_rating_source=excluded.web_rating_source,
             access=excluded.access, access_source=excluded.access_source, updated_at=now()`,
          ...params,
        );
      }

      const DEL_CHUNK = 300;
      for (let i = 0; i < merged.length; i += DEL_CHUNK) {
        const ids = merged.slice(i, i + DEL_CHUNK).map((g) => g.id);
        await db.run(`DELETE FROM prices WHERE golf_id IN (${ids.map(() => '?').join(',')})`, ...ids);
      }

      const allPrices: { golfId: string; p: PriceRow }[] = [];
      for (const g of merged) {
        for (const p of g.prices ?? []) allPrices.push({ golfId: g.id, p });
      }
      const PRICE_CHUNK = 250;
      const priceTuple = '(?,?,?,?,?,?,?,?,?,?,?)';
      for (let i = 0; i < allPrices.length; i += PRICE_CHUNK) {
        const chunk = allPrices.slice(i, i + PRICE_CHUNK);
        const params: unknown[] = [];
        for (const { golfId, p } of chunk) {
          params.push(
            golfId,
            p.category,
            p.season,
            p.dayType,
            p.amount,
            p.currency,
            p.note ?? null,
            p.fromTime ?? null,
            p.toTime ?? null,
            p.fromDate ?? null,
            p.toDate ?? null,
          );
        }
        await db.run(
          `INSERT INTO prices (golf_id, category, season, day_type, amount, currency, note, from_time, to_time, from_date, to_date)
           VALUES ${chunk.map(() => priceTuple).join(',')}`,
          ...params,
        );
      }

      // Nettoie les anciennes fiches BRS Golf / IntelligentGolf retirées du catalogue (robots.txt),
      // uniquement si elles n'ont ni tarif relevé ni aucune donnée utilisateur / admin associée.
      const keepIds = new Set(CURATED_GOLFS.map((g) => g.id));
      const staleBrsIg = existingRows
        .filter(
          (r) =>
            !keepIds.has(r.id) &&
            r.booking_url &&
            (/visitors\.brsgolf\.com/i.test(r.booking_url) || /\.intelligentgolf\.co\.uk\/visitorbooking/i.test(r.booking_url)),
        )
        .map((r) => r.id);
      for (let i = 0; i < staleBrsIg.length; i += DEL_CHUNK) {
        const chunk = staleBrsIg.slice(i, i + DEL_CHUNK);
        await db.run(
          `DELETE FROM golfs g
           WHERE g.is_demo = 0
             AND g.id IN (${chunk.map(() => '?').join(',')})
             AND (g.offers IS NULL OR g.offers = '' OR g.offers = '[]')
             AND NOT EXISTS (SELECT 1 FROM prices p WHERE p.golf_id = g.id)
             AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.golf_id = g.id)
             AND NOT EXISTS (SELECT 1 FROM outings o WHERE o.golf_id = g.id)
             AND NOT EXISTS (SELECT 1 FROM user_favorites f WHERE f.golf_id = g.id)
             AND NOT EXISTS (SELECT 1 FROM booking_events b WHERE b.golf_id = g.id)
             AND NOT EXISTS (SELECT 1 FROM golf_paid_prices gp WHERE gp.golf_id = g.id)
             AND NOT EXISTS (SELECT 1 FROM club_claim_tokens ct WHERE ct.golf_id = g.id)`,
          ...chunk,
        );
      }

      await db.run(
        'INSERT INTO api_cache (key, value, expires_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at',
        KEY,
        v,
        Number.MAX_SAFE_INTEGER,
      );
    });
    console.log(`⛳ ${CURATED_GOLFS.length} fiches de golf vérifiées importées (${v})`);
  })().catch((e) => {
    done = null;
    console.error('[curated]', (e as Error).message);
  });
  return done;
}

/**
 * Photos horodatées de l'entonnoir « Les golfs et les tarifs » (onglet Admin › Évolution).
 *
 * Règle absolue : aucun historique n'est reconstitué ni inventé avant la première photo réelle.
 * Clé primaire `(hour_bucket, region)` (`YYYY-MM-DDTHH` UTC) : au plus un point par heure et par région,
 * mis à jour proprement lors d'un clic sur « Recalculer » ou d'une synchronisation du répertoire mondial,
 * et capturé automatiquement toutes les 2 h via la tâche planifiée existante.
 */
import { db } from '../db/index.ts';
import type { UnifiedGolfCourse } from './golfMetrics.ts';
import type { CoverageReport } from '../services/coverage.ts';

export const FUNNEL_ALL_REGION = '__all__';

export interface FunnelSnapshotPoint {
  capturedAt: string;
  knownGolfs: number;
  contactable: number;
  bookableOrPriced: number;
  withPrice: number;
  bookingLink: number;
  live: number;
  reliableCount: number | null;
  reliablePriced: number | null;
  reliablePct: number | null;
}

export interface FunnelHistoryResponse {
  region: string;
  days: number | null;
  regions: string[];
  firstCapturedAt: string | null;
  points: FunnelSnapshotPoint[];
}

export function hourBucketUtc(date: Date = new Date()): string {
  return date.toISOString().slice(0, 13); // YYYY-MM-DDTHH
}

function pct1(n: number, d: number): number | null {
  if (d <= 0) return null;
  return Math.round((n / d) * 1000) / 10;
}

/**
 * Enregistre une photo horodatée de l'entonnoir (Monde `__all__` + chaque région du tableau « Tarifs par région »).
 * Calcule aussi la part de prix fiables 🟢+⚪ par région à partir du catalogue unifié déjà chargé.
 */
export async function recordFunnelSnapshot(
  report: CoverageReport,
  courses: UnifiedGolfCourse[],
  regionOf: (lat: number, lon: number, country?: string | null) => string,
  source: 'recalculate' | 'world_sync' | 'scheduled' | 'auto' = 'auto',
  now: Date = new Date(),
): Promise<void> {
  const capturedAt = now.toISOString();
  const bucket = hourBucketUtc(now);

  // Calcule 🟢+⚪ (reliable) et golfs publics affichant un prix (priced) par région du tableau
  const reliableByRegion = new Map<string, { reliable: number; priced: number }>();
  for (const c of courses) {
    if (c.priceTier === 'members' || c.priceTier === 'none') continue;
    const rName =
      c.lat != null && c.lon != null
        ? regionOf(c.lat, c.lon, c.country === 'UNKNOWN' ? null : c.country)
        : 'Autres (hors zones suivies)';
    const cur = reliableByRegion.get(rName) ?? { reliable: 0, priced: 0 };
    cur.priced += 1;
    if (c.priceTier === 'live' || c.priceTier === 'official') cur.reliable += 1;
    reliableByRegion.set(rName, cur);
  }

  const mondePr = report.priceReliability?.byZone.find((z) => z.id === 'monde') ?? null;
  // Exactement le chiffre de l'entonnoir (« Golfs connus dans le monde » = report.world.golfs en prod ;
  // repli sur contactable / totals.golfs uniquement si world_golfs n'a pas encore été importé en local).
  const allKnown = Math.max(report.world?.golfs ?? 0, report.contactable ?? 0, report.totals.golfs);
  const rowsToWrite: {
    region: string;
    knownGolfs: number;
    contactable: number;
    bookableOrPriced: number;
    withPrice: number;
    bookingLink: number;
    live: number;
    reliableCount: number | null;
    reliablePriced: number | null;
    reliablePct: number | null;
  }[] = [
    {
      region: FUNNEL_ALL_REGION,
      knownGolfs: allKnown,
      contactable: report.contactable ?? 0,
      bookableOrPriced: report.totals.golfs,
      withPrice: report.totals.withPrice,
      bookingLink: report.totals.bookingLink,
      live: report.totals.live,
      reliableCount: mondePr ? mondePr.reliable : null,
      reliablePriced: mondePr ? mondePr.pricedGolfs : null,
      reliablePct: mondePr ? mondePr.reliablePctOfPriced : null,
    },
  ];

  for (const r of report.regions) {
    const rel = reliableByRegion.get(r.name);
    rowsToWrite.push({
      region: r.name,
      knownGolfs: r.osmGolfs ?? 0,
      contactable: r.contactable ?? r.golfs,
      bookableOrPriced: r.golfs,
      withPrice: r.withPrice,
      bookingLink: r.bookingLink,
      live: r.live,
      reliableCount: rel ? rel.reliable : 0,
      reliablePriced: rel ? rel.priced : 0,
      reliablePct: rel ? pct1(rel.reliable, rel.priced) : null,
    });
  }

  for (const row of rowsToWrite) {
    await db.run(
      `INSERT INTO funnel_snapshots (
         captured_at, hour_bucket, region,
         known_golfs, contactable, bookable_or_priced, with_price, booking_link, live,
         reliable_count, reliable_priced, reliable_pct, source
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (hour_bucket, region) DO UPDATE SET
         captured_at = excluded.captured_at,
         known_golfs = excluded.known_golfs,
         contactable = excluded.contactable,
         bookable_or_priced = excluded.bookable_or_priced,
         with_price = excluded.with_price,
         booking_link = excluded.booking_link,
         live = excluded.live,
         reliable_count = excluded.reliable_count,
         reliable_priced = excluded.reliable_priced,
         reliable_pct = excluded.reliable_pct,
         source = excluded.source`,
      capturedAt,
      bucket,
      row.region,
      row.knownGolfs,
      row.contactable,
      row.bookableOrPriced,
      row.withPrice,
      row.bookingLink,
      row.live,
      row.reliableCount,
      row.reliablePriced,
      row.reliablePct,
      source,
    );
  }
}

/**
 * Lit l'historique réel de l'entonnoir pour une région et une fenêtre (24 h, 7 j, 30 j, 90 j, 180 j, 365 j ou tout).
 * - Sur 24 h (`days === 1`) : résolution horaire (tous les points enregistrés sur les 24 dernières heures).
 * - Sur 7 j et plus : au plus un point par jour UTC (la dernière photo réelle de chaque journée) pour garder la courbe lisible.
 * - Aucun point inventé avant la première photo réelle.
 */
export async function getFunnelHistory(opts: {
  days: number | null;
  region?: string | null;
  now?: Date;
}): Promise<FunnelHistoryResponse> {
  const now = opts.now ?? new Date();
  const region = opts.region?.trim() || FUNNEL_ALL_REGION;
  const days = opts.days;
  const sinceIso = days ? new Date(now.getTime() - days * 86_400_000).toISOString() : null;

  const [rawPoints, regionRows, firstRow] = await Promise.all([
    db.all<{
      capturedAt: string;
      hourBucket: string;
      knownGolfs: number;
      contactable: number;
      bookableOrPriced: number;
      withPrice: number;
      bookingLink: number;
      live: number;
      reliableCount: number | null;
      reliablePriced: number | null;
      reliablePct: number | null;
    }>(
      `SELECT captured_at::text AS "capturedAt",
              hour_bucket AS "hourBucket",
              known_golfs AS "knownGolfs",
              contactable,
              bookable_or_priced AS "bookableOrPriced",
              with_price AS "withPrice",
              booking_link AS "bookingLink",
              live,
              reliable_count AS "reliableCount",
              reliable_priced AS "reliablePriced",
              reliable_pct AS "reliablePct"
       FROM funnel_snapshots
       WHERE region = ?${sinceIso ? ' AND captured_at >= ?' : ''}
       ORDER BY captured_at ASC`,
      ...(sinceIso ? [region, sinceIso] : [region]),
    ),
    db.all<{ region: string }>(
      `SELECT DISTINCT region FROM funnel_snapshots WHERE region <> ? ORDER BY region ASC`,
      FUNNEL_ALL_REGION,
    ),
    db.get<{ firstAt: string | null }>(
      `SELECT MIN(captured_at)::text AS "firstAt" FROM funnel_snapshots WHERE region = ?`,
      region,
    ),
  ]);

  // Pour les fenêtres > 24 h : on garde la dernière photo réelle de chaque jour UTC
  let points: FunnelSnapshotPoint[];
  if (days === 1) {
    points = rawPoints.map((r) => ({
      capturedAt: new Date(r.capturedAt).toISOString(),
      knownGolfs: r.knownGolfs,
      contactable: r.contactable,
      bookableOrPriced: r.bookableOrPriced,
      withPrice: r.withPrice,
      bookingLink: r.bookingLink,
      live: r.live,
      reliableCount: r.reliableCount,
      reliablePriced: r.reliablePriced,
      reliablePct: r.reliablePct,
    }));
  } else {
    const byDay = new Map<string, FunnelSnapshotPoint>();
    for (const r of rawPoints) {
      const iso = new Date(r.capturedAt).toISOString();
      const day = iso.slice(0, 10);
      byDay.set(day, {
        capturedAt: iso,
        knownGolfs: r.knownGolfs,
        contactable: r.contactable,
        bookableOrPriced: r.bookableOrPriced,
        withPrice: r.withPrice,
        bookingLink: r.bookingLink,
        live: r.live,
        reliableCount: r.reliableCount,
        reliablePriced: r.reliablePriced,
        reliablePct: r.reliablePct,
      });
    }
    points = [...byDay.values()];
  }

  return {
    region,
    days,
    regions: regionRows.map((r) => r.region),
    firstCapturedAt: firstRow?.firstAt ? new Date(firstRow.firstAt).toISOString() : null,
    points,
  };
}

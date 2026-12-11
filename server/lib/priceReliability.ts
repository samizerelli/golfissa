/**
 * KPI hebdomadaire « prix fiables » (PRIX-FIABLES.md) :
 * Part des prix affichés en niveau 🟢 (en direct sur le moteur du club) ou ⚪ (tarif officiel du club valable à la date),
 * ventilée par zones strictement emboîtées Marbella ⊂ Costa del Sol ⊂ Espagne ⊂ Monde et par niveau (🟢 / ⚪ / 🔘 / NA).
 *
 * Source unique : `loadUnifiedGolfCatalog` (même catalogue dédoublonné pour Admin, Snapshot marketing et /mcp).
 */
import { db } from '../db/index.ts';
import type { MarketingZoneId, UnifiedGolfCourse } from './golfMetrics.ts';

export const RELIABLE_PRICE_ZONES: { id: MarketingZoneId; label: string; scope: string }[] = [
  { id: 'marbella', label: 'Marbella', scope: 'ES · rayon 35 km autour de Marbella (36.51, -4.885)' },
  { id: 'costa-del-sol', label: 'Costa del Sol', scope: 'ES · rectangle 36.15..36.90 N, -5.45..-3.80 E (Sotogrande à Vélez-Málaga)' },
  { id: 'espagne', label: 'Espagne', scope: 'ES · Espagne entière' },
  { id: 'monde', label: 'Monde', scope: 'Tous les pays' },
];

export interface PriceReliabilityZoneKpi {
  id: MarketingZoneId;
  label: string;
  scope: string;
  totalGolfs: number;
  publicGolfs: number;
  membersOnly: number;
  curatedPublic: number;
  curatedReliable: number;
  /** Golfs publics affichant un montant (🟢 + ⚪ + 🔘) */
  pricedGolfs: number;
  /** 🟢 Prix en direct (Golfmanager, TeeItUp, ClubV1) */
  live: number;
  /** Sous-ensemble de 🟢 servi par Golfmanager */
  liveGolfmanager: number;
  /** ⚪ Grille officielle du club couvrant la date du jour (hors 🟢) */
  official: number;
  /** 🔘 Tarif indicatif (plateforme « dès » ou grille hors période) */
  indicative: number;
  /** NA : aucun tarif publié (ni moteur live, ni grille, ni offre tarifée) */
  none: number;
  /** 🟢 + ⚪ */
  reliable: number;
  /** Part (%) 🟢 ou ⚪ parmi les golfs affichant un prix (`reliable / pricedGolfs`) */
  reliablePctOfPriced: number;
  /** Part (%) 🟢 ou ⚪ parmi les fiches vérifiées publiques (`curatedReliable / curatedPublic`) */
  reliablePctOfCurated: number;
  /** Part (%) 🟢 ou ⚪ parmi tous les golfs publics recensés (`reliable / publicGolfs`) */
  reliablePctOfPublic: number;
}

export interface PriceReliabilityWeeklyRow {
  weekStart: string;
  zone: MarketingZoneId;
  totalGolfs: number;
  publicGolfs: number;
  membersOnly: number;
  curatedPublic: number;
  curatedReliable: number;
  pricedGolfs: number;
  live: number;
  liveGolfmanager: number;
  official: number;
  indicative: number;
  none: number;
  reliable: number;
  reliablePctOfPriced: number;
  reliablePctOfCurated: number;
  reliablePctOfPublic: number;
  capturedAt: string;
}

export interface PriceReliabilityReport {
  asOfDate: string;
  currentWeek: string;
  definition: string;
  byZone: PriceReliabilityZoneKpi[];
  weeklyHistory: PriceReliabilityWeeklyRow[];
}

export const PRICE_RELIABILITY_DEFINITION =
  'Part des prix affichés en niveau 🟢 (en direct sur le moteur du club) ou ⚪ (tarif officiel du club valable à la date), par zones strictement emboîtées Marbella ⊂ Costa del Sol ⊂ Espagne ⊂ Monde (ne jamais additionner les zones). Les clubs privés réservés aux membres sont comptés à part.';

function pct1(n: number, d: number): number {
  return d > 0 ? Math.round((n / d) * 1000) / 10 : 0;
}

/** Lundi ISO UTC (`YYYY-MM-DD`) de la semaine contenant `date`. */
export function isoWeekStartUtc(date: Date = new Date()): string {
  const utc = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dow = utc.getUTCDay(); // 0 = dimanche .. 6 = samedi
  const diffToMonday = dow === 0 ? -6 : 1 - dow;
  utc.setUTCDate(utc.getUTCDate() + diffToMonday);
  return utc.toISOString().slice(0, 10);
}

/** Calcule le KPI « prix fiables » (🟢 / ⚪ / 🔘 / NA) par zone à partir du catalogue unifié dédoublonné. */
export function computePriceReliabilityByZone(courses: UnifiedGolfCourse[]): PriceReliabilityZoneKpi[] {
  const byId = new Map<MarketingZoneId, PriceReliabilityZoneKpi>();
  for (const z of RELIABLE_PRICE_ZONES) {
    byId.set(z.id, {
      id: z.id,
      label: z.label,
      scope: z.scope,
      totalGolfs: 0,
      publicGolfs: 0,
      membersOnly: 0,
      curatedPublic: 0,
      curatedReliable: 0,
      pricedGolfs: 0,
      live: 0,
      liveGolfmanager: 0,
      official: 0,
      indicative: 0,
      none: 0,
      reliable: 0,
      reliablePctOfPriced: 0,
      reliablePctOfCurated: 0,
      reliablePctOfPublic: 0,
    });
  }

  for (const c of courses) {
    for (const zid of c.zones) {
      const b = byId.get(zid);
      if (!b) continue;
      b.totalGolfs += 1;
      if (c.priceTier === 'members') {
        b.membersOnly += 1;
        continue;
      }
      b.publicGolfs += 1;
      if (c.isCurated) b.curatedPublic += 1;
      if (c.priceTier === 'live') {
        b.live += 1;
        if (c.withLiveGolfmanager) b.liveGolfmanager += 1;
        b.reliable += 1;
        b.pricedGolfs += 1;
        if (c.isCurated) b.curatedReliable += 1;
      } else if (c.priceTier === 'official') {
        b.official += 1;
        b.reliable += 1;
        b.pricedGolfs += 1;
        if (c.isCurated) b.curatedReliable += 1;
      } else if (c.priceTier === 'indicative') {
        b.indicative += 1;
        b.pricedGolfs += 1;
      } else {
        b.none += 1;
      }
    }
  }

  const out: PriceReliabilityZoneKpi[] = [];
  for (const z of RELIABLE_PRICE_ZONES) {
    const b = byId.get(z.id)!;
    b.reliablePctOfPriced = pct1(b.reliable, b.pricedGolfs);
    b.reliablePctOfCurated = pct1(b.curatedReliable, b.curatedPublic);
    b.reliablePctOfPublic = pct1(b.reliable, b.publicGolfs);
    out.push(b);
  }
  return out;
}

/** Contrôle mathématique strict des invariants par zone et d'emboîtement Marbella ⊂ Costa del Sol ⊂ Espagne ⊂ Monde. */
export function assertPriceReliabilityInvariants(byZone: PriceReliabilityZoneKpi[]): void {
  const byId = new Map(byZone.map((z) => [z.id, z]));
  for (const z of byZone) {
    if (z.publicGolfs + z.membersOnly !== z.totalGolfs) {
      throw new Error(`Consistency guard (priceReliability.${z.id}): publicGolfs+membersOnly !== totalGolfs`);
    }
    if (z.live + z.official + z.indicative + z.none !== z.publicGolfs) {
      throw new Error(`Consistency guard (priceReliability.${z.id}): tier sum !== publicGolfs`);
    }
    if (z.live + z.official !== z.reliable) {
      throw new Error(`Consistency guard (priceReliability.${z.id}): live+official !== reliable`);
    }
    if (z.live + z.official + z.indicative !== z.pricedGolfs) {
      throw new Error(`Consistency guard (priceReliability.${z.id}): pricedGolfs mismatch`);
    }
    if (z.liveGolfmanager > z.live) {
      throw new Error(`Consistency guard (priceReliability.${z.id}): liveGolfmanager > live`);
    }
    if (z.curatedReliable > z.curatedPublic || z.curatedPublic > z.publicGolfs) {
      throw new Error(`Consistency guard (priceReliability.${z.id}): curated counts invalid`);
    }
  }
  const chain: MarketingZoneId[] = ['marbella', 'costa-del-sol', 'espagne', 'monde'];
  for (let i = 0; i < chain.length - 1; i++) {
    const sub = byId.get(chain[i]);
    const sup = byId.get(chain[i + 1]);
    if (!sub || !sup) continue;
    for (const k of [
      'totalGolfs',
      'publicGolfs',
      'membersOnly',
      'curatedPublic',
      'curatedReliable',
      'pricedGolfs',
      'live',
      'liveGolfmanager',
      'official',
      'indicative',
      'none',
      'reliable',
    ] as const) {
      if (sub[k] > sup[k]) {
        throw new Error(`Consistency guard (priceReliability): ${sub.id}.${k} (${sub[k]}) > ${sup.id}.${k} (${sup[k]})`);
      }
    }
  }
}

/** Enregistre/met à jour le cliché hebdomadaire (lundi ISO) en base (appelé côté admin / tâches planifiées, jamais en lecture seule /mcp). */
export async function recordWeeklyPriceReliabilitySnapshot(
  byZone: PriceReliabilityZoneKpi[],
  now: Date = new Date(),
): Promise<void> {
  const weekStart = isoWeekStartUtc(now);
  const capturedAt = now.toISOString();
  for (const z of byZone) {
    await db.run(
      `INSERT INTO price_reliability_weekly (
         week_start, zone, total_golfs, public_golfs, members_only,
         curated_public, curated_reliable, live_count, live_golfmanager,
         official_count, indicative_count, none_count, reliable_count,
         reliable_pct_priced, reliable_pct_public, reliable_pct_curated, captured_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (week_start, zone) DO UPDATE SET
         total_golfs = excluded.total_golfs,
         public_golfs = excluded.public_golfs,
         members_only = excluded.members_only,
         curated_public = excluded.curated_public,
         curated_reliable = excluded.curated_reliable,
         live_count = excluded.live_count,
         live_golfmanager = excluded.live_golfmanager,
         official_count = excluded.official_count,
         indicative_count = excluded.indicative_count,
         none_count = excluded.none_count,
         reliable_count = excluded.reliable_count,
         reliable_pct_priced = excluded.reliable_pct_priced,
         reliable_pct_public = excluded.reliable_pct_public,
         reliable_pct_curated = excluded.reliable_pct_curated,
         captured_at = excluded.captured_at`,
      weekStart,
      z.id,
      z.totalGolfs,
      z.publicGolfs,
      z.membersOnly,
      z.curatedPublic,
      z.curatedReliable,
      z.live,
      z.liveGolfmanager,
      z.official,
      z.indicative,
      z.none,
      z.reliable,
      z.reliablePctOfPriced,
      z.reliablePctOfPublic,
      z.reliablePctOfCurated,
      capturedAt,
    );
  }
}

/** Lit l'historique hebdomadaire en lecture seule (SELECT uniquement) et y superpose la semaine en cours calculée à l'instant. */
export async function loadWeeklyPriceReliabilityHistory(
  currentByZone: PriceReliabilityZoneKpi[],
  now: Date = new Date(),
  limitWeeks = 12,
): Promise<PriceReliabilityWeeklyRow[]> {
  const currentWeek = isoWeekStartUtc(now);
  const capturedAt = now.toISOString();
  const rows = await db
    .all<{
      weekStart: string;
      zone: MarketingZoneId;
      totalGolfs: number;
      publicGolfs: number;
      membersOnly: number;
      curatedPublic: number;
      curatedReliable: number;
      live: number;
      liveGolfmanager: number;
      official: number;
      indicative: number;
      none: number;
      reliable: number;
      reliablePctOfPriced: number;
      reliablePctOfPublic: number;
      reliablePctOfCurated: number;
      capturedAt: string;
    }>(
      `SELECT week_start AS "weekStart", zone,
              total_golfs AS "totalGolfs", public_golfs AS "publicGolfs", members_only AS "membersOnly",
              curated_public AS "curatedPublic", curated_reliable AS "curatedReliable",
              live_count AS live, live_golfmanager AS "liveGolfmanager",
              official_count AS official, indicative_count AS indicative, none_count AS none,
              reliable_count AS reliable,
              reliable_pct_priced AS "reliablePctOfPriced",
              reliable_pct_public AS "reliablePctOfPublic",
              reliable_pct_curated AS "reliablePctOfCurated",
              captured_at::text AS "capturedAt"
       FROM price_reliability_weekly
       ORDER BY week_start DESC, zone ASC
       LIMIT ?`,
      limitWeeks * RELIABLE_PRICE_ZONES.length,
    )
    .catch(() => []);

  const map = new Map<string, PriceReliabilityWeeklyRow>();
  for (const r of rows) {
    map.set(`${r.weekStart}:${r.zone}`, {
      ...r,
      pricedGolfs: r.live + r.official + r.indicative,
    });
  }
  for (const z of currentByZone) {
    map.set(`${currentWeek}:${z.id}`, {
      weekStart: currentWeek,
      zone: z.id,
      totalGolfs: z.totalGolfs,
      publicGolfs: z.publicGolfs,
      membersOnly: z.membersOnly,
      curatedPublic: z.curatedPublic,
      curatedReliable: z.curatedReliable,
      pricedGolfs: z.pricedGolfs,
      live: z.live,
      liveGolfmanager: z.liveGolfmanager,
      official: z.official,
      indicative: z.indicative,
      none: z.none,
      reliable: z.reliable,
      reliablePctOfPriced: z.reliablePctOfPriced,
      reliablePctOfCurated: z.reliablePctOfCurated,
      reliablePctOfPublic: z.reliablePctOfPublic,
      capturedAt,
    });
  }

  const zoneOrder = new Map(RELIABLE_PRICE_ZONES.map((z, i) => [z.id, i]));
  const distinctWeeks = [...new Set([...map.values()].map((r) => r.weekStart))]
    .sort((a, b) => b.localeCompare(a))
    .slice(0, limitWeeks);
  const keepWeeks = new Set(distinctWeeks);

  return [...map.values()]
    .filter((r) => keepWeeks.has(r.weekStart))
    .sort((a, b) => b.weekStart.localeCompare(a.weekStart) || (zoneOrder.get(a.zone) ?? 9) - (zoneOrder.get(b.zone) ?? 9));
}

export async function buildPriceReliabilityReport(
  courses: UnifiedGolfCourse[],
  opts?: { now?: Date; persist?: boolean; zoneFilter?: MarketingZoneId | null; limitWeeks?: number },
): Promise<PriceReliabilityReport> {
  const now = opts?.now ?? new Date();
  const allZones = computePriceReliabilityByZone(courses);
  assertPriceReliabilityInvariants(allZones);
  if (opts?.persist) {
    await recordWeeklyPriceReliabilitySnapshot(allZones, now).catch(() => undefined);
  }
  const historyAll = await loadWeeklyPriceReliabilityHistory(allZones, now, opts?.limitWeeks ?? 12);
  const zoneFilter = opts?.zoneFilter ?? null;
  return {
    asOfDate: now.toISOString().slice(0, 10),
    currentWeek: isoWeekStartUtc(now),
    definition: PRICE_RELIABILITY_DEFINITION,
    byZone: zoneFilter ? allZones.filter((z) => z.id === zoneFilter) : allZones,
    weeklyHistory: zoneFilter ? historyAll.filter((r) => r.zone === zoneFilter) : historyAll,
  };
}

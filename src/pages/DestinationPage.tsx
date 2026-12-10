import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Compass, ExternalLink, MapPin, Search, ShieldCheck, Star, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { SEO_DESTINATIONS, SEO_DESTINATIONS_BY_SLUG } from '../../shared/destinations';
import { isLiveBookingUrl, realBookingUrl } from '../../shared/engines';
import { destinationsIndexCopy, destinationTitleCopy, getDestinationCopy, localizedPath } from '../../shared/seoLocales';
import { GlassCard } from '../components/glass';
import { HomeButton } from '../components/BackLink';
import { Logo } from '../components/Logo';
import { Badge, buttonClass } from '../components/ui';
import { useI18n } from '../i18n';
import { api } from '../lib/api';
import { cheapestGreenFee, formatMonthDay, formatObservedDate } from '../lib/prices';
import { translatePriceNote } from '../lib/priceNote';
import { useSeo, useSeoLocale } from '../lib/seo';
import { useSettings } from '../lib/settings';
import { useSearch } from '../state/search';

const DEST_COUNT = SEO_DESTINATIONS.length;

const COPY = {
  fr: {
    dirTitle: 'Destinations golf dans le monde | GolFissa',
    dirDesc: `Comparez les green fees et départs en ligne dans ${DEST_COUNT} destinations golf incontournables : Marbella, Algarve, Majorque, Irlande, Afrique du Sud, Genève, Écosse, Dubaï…`,
    dirHeading: 'Destinations golf',
    dirSub: `Explorez nos ${DEST_COUNT} destinations phares (sur 29 800+ parcours dans 191 pays) avec tarifs officiels et réservations directes à 0 % de commission.`,
    exploreMap: 'Explorer sur la carte',
    allDestinations: 'Toutes les destinations',
    coursesFound: (n: number) => `${n} parcours dans un rayon de`,
    verifiedCourses: (n: number) => `${n} parcours vérifiés`,
    countryGuide: 'Guide national →',
    withPrices: (n: number) => `${n} avec tarif`,
    liveLabel: 'Temps réel',
    onlineLabel: 'Résa en ligne',
    verifiedClub: 'Confirmé par le club',
    filterPlaceholder: 'Filtrer par nom, ville ou note…',
    noMatch: 'Aucun parcours ne correspond à ce filtre.',
    resetFilter: 'Effacer les filtres',
    from: 'dès',
    checkedOn: (d: string) => `Relevé le ${d}`,
    notFound: 'Destination introuvable',
    backHome: 'Retour à la carte',
    otherDest: 'Autres destinations populaires',
  },
  en: {
    dirTitle: 'Worldwide Golf Destinations | GolFissa',
    dirDesc: `Compare green fees and direct online tee times across ${DEST_COUNT} top golf destinations: Marbella, Algarve, Mallorca, Ireland, South Africa, Geneva, Scotland, Dubai…`,
    dirHeading: 'Golf destinations',
    dirSub: `Explore our ${DEST_COUNT} flagship destinations (out of 29,800+ courses across 191 countries) with verified green fees and 0% commission direct bookings.`,
    exploreMap: 'Explore on the map',
    allDestinations: 'All destinations',
    coursesFound: (n: number) => `${n} courses within`,
    verifiedCourses: (n: number) => `${n} verified courses`,
    countryGuide: 'Country guide →',
    withPrices: (n: number) => `${n} with rates`,
    liveLabel: 'Live',
    onlineLabel: 'Online booking',
    verifiedClub: 'Confirmed by club',
    filterPlaceholder: 'Filter by name, city or note…',
    noMatch: 'No courses match this filter.',
    resetFilter: 'Clear filters',
    from: 'from',
    checkedOn: (d: string) => `Checked ${d}`,
    notFound: 'Destination not found',
    backHome: 'Back to map',
    otherDest: 'Other popular destinations',
  },
  es: {
    dirTitle: 'Destinos de golf en el mundo | GolFissa',
    dirDesc: `Compara green fees y horarios online en ${DEST_COUNT} destinos top: Marbella, Algarve, Mallorca, Irlanda, Sudáfrica, Ginebra, Escocia, Dubái…`,
    dirHeading: 'Destinos de golf',
    dirSub: `Explora nuestros ${DEST_COUNT} destinos destacados (de más de 29 800 campos en 191 países) con tarifas oficiales y reserva directa sin comisiones.`,
    exploreMap: 'Explorar en el mapa',
    allDestinations: 'Todos los destinos',
    coursesFound: (n: number) => `${n} campos en un radio de`,
    verifiedCourses: (n: number) => `${n} campos verificados`,
    countryGuide: 'Guía nacional →',
    withPrices: (n: number) => `${n} con tarifa`,
    liveLabel: 'Tiempo real',
    onlineLabel: 'Reserva online',
    verifiedClub: 'Confirmado por el club',
    filterPlaceholder: 'Filtrar por nombre, ciudad o nota…',
    noMatch: 'Ningún campo coincide con este filtro.',
    resetFilter: 'Limpiar filtros',
    from: 'desde',
    checkedOn: (d: string) => `Consultado el ${d}`,
    notFound: 'Destino no encontrado',
    backHome: 'Volver al mapa',
    otherDest: 'Otros destinos populares',
  },
  de: {
    dirTitle: 'Golf-Destinationen weltweit | GolFissa',
    dirDesc: `Vergleichen Sie Greenfees und direkte Online-Startzeiten in ${DEST_COUNT} Top-Golfzielen: Marbella, Algarve, Mallorca, Irland, Südafrika, Genf, Schottland, Dubai…`,
    dirHeading: 'Golf-Destinationen',
    dirSub: `Entdecken Sie unsere ${DEST_COUNT} Top-Ziele (aus über 29.800 Plätzen in 191 Ländern) mit geprüften Greenfees und Direktbuchung ohne Provision.`,
    exploreMap: 'Auf der Karte entdecken',
    allDestinations: 'Alle Ziele',
    coursesFound: (n: number) => `${n} Plätze im Umkreis von`,
    verifiedCourses: (n: number) => `${n} geprüfte Plätze`,
    countryGuide: 'Länderguide →',
    withPrices: (n: number) => `${n} mit Preisen`,
    liveLabel: 'Live',
    onlineLabel: 'Online-Buchung',
    verifiedClub: 'Vom Club bestätigt',
    filterPlaceholder: 'Nach Name, Stadt oder Hinweis filtern…',
    noMatch: 'Kein Golfplatz entspricht diesem Filter.',
    resetFilter: 'Filter zurücksetzen',
    from: 'ab',
    checkedOn: (d: string) => `Geprüft am ${d}`,
    notFound: 'Ziel nicht gefunden',
    backHome: 'Zurück zur Karte',
    otherDest: 'Weitere beliebte Ziele',
  },
  nl: {
    dirTitle: 'Golfbestemmingen wereldwijd | GolFissa',
    dirDesc: `Vergelijk greenfees en directe online starttijden op ${DEST_COUNT} top-golfbestemmingen: Marbella, Algarve, Mallorca, Ierland, Zuid-Afrika, Genève, Schotland, Dubai…`,
    dirHeading: 'Golfbestemmingen',
    dirSub: `Ontdek onze ${DEST_COUNT} topbestemmingen (uit meer dan 29.800 banen in 191 landen) met geverifieerde greenfees en directe boeking zonder commissie.`,
    exploreMap: 'Ontdek op de kaart',
    allDestinations: 'Alle bestemmingen',
    coursesFound: (n: number) => `${n} banen binnen een straal van`,
    verifiedCourses: (n: number) => `${n} geverifieerde banen`,
    countryGuide: 'Landengids →',
    withPrices: (n: number) => `${n} met tarief`,
    liveLabel: 'Live',
    onlineLabel: 'Online boeken',
    verifiedClub: 'Bevestigd door club',
    filterPlaceholder: 'Filter op naam, stad of opmerking…',
    noMatch: 'Geen enkele baan komt overeen met dit filter.',
    resetFilter: 'Filters wissen',
    from: 'vanaf',
    checkedOn: (d: string) => `Gecontroleerd op ${d}`,
    notFound: 'Bestemming niet gevonden',
    backHome: 'Terug naar de kaart',
    otherDest: 'Andere populaire bestemmingen',
  },
} as const;

/** Destinations triées selon les recherches réelles des visiteurs (ordre du fichier en attendant ou en cas d'échec) */
function useOrderedDestinations() {
  const q = useQuery({ queryKey: ['destination-order'], queryFn: api.destinationOrder, staleTime: 30 * 60_000, retry: false });
  return useMemo(() => {
    const order = q.data?.order ?? [];
    if (!order.length) return SEO_DESTINATIONS;
    const rank = new Map(order.map((slug, i) => [slug, i]));
    return SEO_DESTINATIONS.map((d, i) => ({ d, r: rank.get(d.slug) ?? order.length + i }))
      .sort((a, b) => a.r - b.r)
      .map((x) => x.d);
  }, [q.data]);
}

export function DestinationsIndexPage() {
  const { lang } = useI18n();
  const seoLocale = useSeoLocale();
  const c = COPY[lang] ?? COPY.fr;
  const idxSeo = destinationsIndexCopy(seoLocale, SEO_DESTINATIONS.length);
  const homePath = localizedPath(seoLocale, '/');
  useSeo({
    lang: seoLocale,
    title: idxSeo.title,
    description: idxSeo.description,
    canonicalPath: localizedPath(seoLocale, '/golfs'),
    hreflangBasePath: '/golfs',
  });
  const destinations = useOrderedDestinations();

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 pb-20">
      <div className="mx-auto max-w-4xl space-y-5">
        <header className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Link to={homePath} className="inline-flex items-center gap-2 text-sm font-semibold text-link hover:underline">
              <ArrowLeft className="size-4" aria-hidden /> {c.backHome}
            </Link>
            <HomeButton to={homePath} />
          </div>
          <Link to={homePath} className="inline-flex items-center gap-2">
            <Logo className="size-8" />
            <span className="font-semibold tracking-tight">
              Gol<span className="text-gold-ink">Fissa</span>
            </span>
          </Link>
        </header>

        <GlassCard className="space-y-2 p-5 sm:p-6">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{c.dirHeading}</h1>
          <p className="text-sm text-muted">{c.dirSub}</p>
        </GlassCard>

        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {destinations.map((d) => {
            const dCopy = getDestinationCopy(d, seoLocale);
            return (
              <li key={d.slug}>
                <Link
                  to={localizedPath(seoLocale, `/golfs/${d.slug}`)}
                  className="frost glass-interactive flex h-full flex-col justify-between gap-2 rounded-[22px] p-4"
                >
                  <div className="space-y-1">
                    <h2 className="font-semibold text-ink">{dCopy.name}</h2>
                    <p className="text-xs leading-relaxed text-muted">{dCopy.summary}</p>
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-fairway-700 dark:text-fairway-300">
                    <MapPin className="size-3.5" aria-hidden /> {d.curatedSet ? c.countryGuide : `${d.radiusKm} km →`}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

export function DestinationPage() {
  const { slug } = useParams();
  const { t, lang, locale } = useI18n();
  const seoLocale = useSeoLocale();
  const { money, convert } = useSettings();
  const { setOrigin, setRadius } = useSearch();
  const navigate = useNavigate();
  const c = COPY[lang] ?? COPY.fr;
  const dest = slug ? SEO_DESTINATIONS_BY_SLUG.get(slug.toLowerCase()) : undefined;
  const [filterText, setFilterText] = useState('');
  const [onlyOnline, setOnlyOnline] = useState(false);
  const [onlyVerified, setOnlyVerified] = useState(false);
  const ordered = useOrderedDestinations();

  const q = useQuery({
    queryKey: ['dest-golfs', dest?.slug],
    queryFn: ({ signal }) => (dest!.curatedSet ? api.destinationGolfs(dest!.slug, signal) : api.golfs(dest!.lat, dest!.lon, dest!.radiusKm, signal)),
    enabled: !!dest,
    staleTime: 10 * 60_000,
  });

  const destCopy = dest ? getDestinationCopy(dest, seoLocale) : null;
  const destName = destCopy?.name ?? c.notFound;
  const destDesc = destCopy?.summary ?? c.dirDesc;
  const destTitle = dest ? destinationTitleCopy(seoLocale, destName) : null;
  const destCanonicalPath = dest ? localizedPath(seoLocale, `/golfs/${dest.slug}`) : null;
  const homePath = localizedPath(seoLocale, '/');
  const dirPath = localizedPath(seoLocale, '/golfs');

  useSeo({
    lang: seoLocale,
    title: destTitle ? destTitle.title : `${c.notFound} | GolFissa`,
    description: destDesc,
    canonicalPath: destCanonicalPath,
    hreflangBasePath: dest ? `/golfs/${dest.slug}` : null,
    jsonLd:
      dest && destTitle && destCanonicalPath
        ? {
            '@context': 'https://schema.org',
            '@type': 'CollectionPage',
            name: destTitle.collectionName,
            description: destDesc,
            inLanguage: seoLocale,
            url: `https://www.golfissa.com${destCanonicalPath}`,
          }
        : null,
  });

  if (!dest) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 p-6 text-center">
        <h1 className="text-2xl font-bold">{c.notFound}</h1>
        <Link to={dirPath} className={buttonClass('primary')}>
          {c.allDestinations}
        </Link>
      </div>
    );
  }

  const openOnMap = () => {
    setOrigin({ lat: dest.lat, lon: dest.lon, label: destName, source: 'search' });
    setRadius(dest.radiusKm);
    navigate(homePath);
  };

  const golfs = (q.data?.golfs ?? []).slice().sort((a, b) => {
    const score = (g: typeof a) =>
      (g.priceReliability === 'verified' ? 8 : 0) +
      (isLiveBookingUrl(g.bookingUrl) ? 4 : 0) +
      (g.prices.length > 0 ? 2 : 0) +
      (realBookingUrl(g.bookingUrl, g.website) ? 1 : 0);
    if (dest.curatedSet) return score(b) - score(a) || a.name.localeCompare(b.name, locale);
    return score(b) - score(a) || (a.distanceKm ?? 999) - (b.distanceKm ?? 999);
  });
  const pricedCount = golfs.filter((g) => g.prices.length > 0 || isLiveBookingUrl(g.bookingUrl)).length;
  const liveCount = golfs.filter((g) => isLiveBookingUrl(g.bookingUrl)).length;
  const onlineCount = golfs.filter((g) => isLiveBookingUrl(g.bookingUrl) || Boolean(realBookingUrl(g.bookingUrl, g.website))).length;
  const verifiedCount = golfs.filter((g) => g.priceReliability === 'verified').length;
  const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const needle = fold(filterText.trim());
  const filteredGolfs = golfs.filter((g) => {
    if (onlyOnline && !isLiveBookingUrl(g.bookingUrl) && !realBookingUrl(g.bookingUrl, g.website)) return false;
    if (onlyVerified && g.priceReliability !== 'verified') return false;
    if (!needle) return true;
    const hay = fold([g.name, g.address ?? '', ...g.prices.map((p) => p.note ?? '')].join(' '));
    return hay.includes(needle);
  });
  const hasActiveFilter = Boolean(needle) || onlyOnline || onlyVerified;
  const others = ordered.filter((d) => d.slug !== dest.slug).slice(0, 10);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 pb-20">
      <div className="mx-auto max-w-4xl space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Link to={dirPath} replace className="inline-flex items-center gap-1.5 text-sm font-semibold text-link hover:underline">
              <ArrowLeft className="size-4" aria-hidden /> {c.allDestinations}
            </Link>
            <HomeButton to={homePath} />
          </div>
          <Link to={homePath} className="inline-flex items-center gap-2">
            <Logo className="size-8" />
            <span className="font-semibold tracking-tight">
              Gol<span className="text-gold-ink">Fissa</span>
            </span>
          </Link>
        </header>

        <GlassCard className="space-y-4 p-5 sm:p-6">
          <div className="space-y-1.5">
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Golf · {destName}</h1>
            <p className="text-sm leading-relaxed text-muted">{destDesc}</p>
          </div>
          {q.data && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              <Badge>{dest.curatedSet ? c.verifiedCourses(golfs.length) : `${c.coursesFound(golfs.length)} ${dest.radiusKm} km`}</Badge>
              {pricedCount > 0 && <Badge tone="green">{c.withPrices(pricedCount)}</Badge>}
              {liveCount > 0 && <Badge tone="green">{liveCount} · {c.liveLabel}</Badge>}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={openOnMap} className={buttonClass('primary')}>
              <Compass className="size-4" aria-hidden /> {c.exploreMap}
            </button>
          </div>
        </GlassCard>

        {q.isLoading && (
          <ul className="space-y-2" aria-busy="true">
            {[0, 1, 2, 3, 4].map((i) => (
              <li key={i} className="frost h-20 rounded-[20px] p-4">
                <div className="skeleton h-4 w-2/3" />
                <div className="skeleton mt-2 h-3 w-1/3" />
              </li>
            ))}
          </ul>
        )}

        {q.data && golfs.length > 3 && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="frost flex h-10 basis-full items-center gap-2 rounded-full px-3.5 sm:min-w-[220px] sm:flex-1 sm:basis-auto">
              <Search className="size-4 shrink-0 text-muted" aria-hidden />
              <input
                type="search"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder={c.filterPlaceholder}
                aria-label={c.filterPlaceholder}
                className="min-w-0 flex-1 bg-transparent text-sm focus:outline-none"
              />
              {filterText && (
                <button type="button" onClick={() => setFilterText('')} aria-label={c.resetFilter} className="text-muted hover:text-ink">
                  <X className="size-4" aria-hidden />
                </button>
              )}
            </label>
            {onlineCount > 0 && (
              <button
                type="button"
                aria-pressed={onlyOnline}
                onClick={() => setOnlyOnline((v) => !v)}
                className={
                  onlyOnline
                    ? 'h-9 rounded-full border border-fairway-700 bg-fairway-700 px-3 text-xs font-semibold text-white dark:border-fairway-300 dark:bg-fairway-300 dark:text-fairway-950'
                    : 'h-9 rounded-full border border-line bg-white/75 px-3 text-xs font-semibold text-muted hover:text-ink dark:bg-white/10'
                }
              >
                {c.onlineLabel} ({onlineCount})
              </button>
            )}
            {verifiedCount > 0 && (
              <button
                type="button"
                aria-pressed={onlyVerified}
                onClick={() => setOnlyVerified((v) => !v)}
                className={
                  onlyVerified
                    ? 'inline-flex h-9 items-center gap-1 rounded-full border border-fairway-700 bg-fairway-700 px-3 text-xs font-semibold text-white dark:border-fairway-300 dark:bg-fairway-300 dark:text-fairway-950'
                    : 'inline-flex h-9 items-center gap-1 rounded-full border border-line bg-white/75 px-3 text-xs font-semibold text-muted hover:text-ink dark:bg-white/10'
                }
              >
                <ShieldCheck className="size-3.5" aria-hidden /> {c.verifiedClub} ({verifiedCount})
              </button>
            )}
          </div>
        )}

        {q.data && hasActiveFilter && filteredGolfs.length === 0 && (
          <GlassCard className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm text-muted">
            <span>{c.noMatch}</span>
            <button
              type="button"
              onClick={() => {
                setFilterText('');
                setOnlyOnline(false);
                setOnlyVerified(false);
              }}
              className={buttonClass('secondary', 'sm')}
            >
              {c.resetFilter}
            </button>
          </GlassCard>
        )}

        {q.data && (
          <ul className="space-y-2">
            {(dest.curatedSet ? filteredGolfs : filteredGolfs.slice(0, 80)).map((g) => {
              const fee = cheapestGreenFee(g, convert);
              const live = isLiveBookingUrl(g.bookingUrl);
              const hasOnline = Boolean(realBookingUrl(g.bookingUrl, g.website));
              const feePeriod =
                fee?.fromDate && fee?.toDate ? `${formatMonthDay(fee.fromDate, locale)} – ${formatMonthDay(fee.toDate, locale)}` : null;
              return (
                <li key={g.id}>
                  <Link
                    to={localizedPath(seoLocale, `/golf/${encodeURIComponent(g.id)}`)}
                    className="frost glass-interactive flex items-center justify-between gap-3 rounded-[20px] px-4 py-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="truncate font-semibold text-ink">{g.name}</h2>
                        {g.priceReliability === 'verified' && (
                          <Badge tone="green">
                            <ShieldCheck className="size-3" aria-hidden /> {c.verifiedClub}
                          </Badge>
                        )}
                        {live && <Badge tone="green">{c.liveLabel}</Badge>}
                        {!live && hasOnline && <Badge>{c.onlineLabel}</Badge>}
                      </div>
                      <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted tabular-nums">
                        {g.rating && (
                          <span
                            title={
                              g.rating.source
                                ? `${g.rating.average.toLocaleString(locale)} / 5 (${g.rating.source})`
                                : `${g.rating.average.toLocaleString(locale)} / 5`
                            }
                            className="inline-flex items-center gap-0.5 font-semibold text-amber-700 dark:text-amber-300"
                          >
                            <Star className="size-3 fill-amber-400 text-amber-500" aria-hidden />
                            {g.rating.average.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                          </span>
                        )}
                        {g.distanceKm != null && <span>{g.distanceKm.toLocaleString(locale)} km</span>}
                        {g.holes && <span>{t('card.holes', { n: g.holes })}</span>}
                        {feePeriod && <span>{feePeriod}</span>}
                        {g.priceUpdatedAt && dest.curatedSet && <span>{c.checkedOn(formatObservedDate(g.priceUpdatedAt, locale))}</span>}
                        {g.address && <span className="truncate">{g.address}</span>}
                      </p>
                      {dest.curatedSet && fee?.note?.trim() && (
                        <p className="text-xs leading-snug text-muted">{translatePriceNote(fee.note, seoLocale)}</p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2 text-right">
                      {fee && (
                        <span className="whitespace-nowrap">
                          <span className="text-[11px] text-muted">{c.from} </span>
                          <span className="text-base font-semibold tabular-nums">{money(fee.amount, fee.currency).text}</span>
                        </span>
                      )}
                      <ExternalLink className="size-4 text-muted" aria-hidden />
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}

        <section className="space-y-2 pt-2">
          <h2 className="text-sm font-semibold tracking-wide text-muted uppercase">{c.otherDest}</h2>
          <div className="flex flex-wrap gap-2">
            {others.map((d) => (
              <Link
                key={d.slug}
                to={localizedPath(seoLocale, `/golfs/${d.slug}`)}
                className="rounded-full border border-line bg-white/75 px-3 py-1.5 text-xs font-semibold text-ink hover:bg-white dark:bg-white/10"
              >
                {getDestinationCopy(d, seoLocale).name}
              </Link>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

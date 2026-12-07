import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Building2, Check, Mail, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CURRENCIES, PRICE_CATEGORIES, type Currency, type PriceCategory, type PriceRow } from '../../shared/types';
import { hasAppHistory, HomeButton } from '../components/BackLink';
import { GlassCard } from '../components/glass';
import { Badge, Button, buttonClass, Notice } from '../components/ui';
import { useI18n } from '../i18n';
import { api, ApiError } from '../lib/api';
import { useSeo } from '../lib/seo';

const EMPTY_ROW = (currency: Currency = 'EUR'): PriceRow => ({
  category: 'green_fee_18',
  season: 'all',
  dayType: 'all',
  amount: 80,
  currency,
  note: '',
  fromDate: null,
  toDate: null,
  fromTime: null,
  toTime: null,
});

export function ClubPortalPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token')?.trim() ?? '';
  const { t, lang } = useI18n();
  useSeo({ title: `${t('clubPortal.badge')} | GolFissa` });

  // Étape 1 : demande de lien magique vérifié sur le domaine du club
  const infoQ = useQuery({
    queryKey: ['club-portal-info', id],
    queryFn: () => api.clubPortalInfo(id),
    enabled: Boolean(id) && !token,
    retry: false,
  });

  // Étape 2 : édition directe via lien magique
  const sessionQ = useQuery({
    queryKey: ['club-portal-session', token],
    queryFn: () => api.clubPortalSession(token),
    enabled: Boolean(token),
    retry: false,
  });

  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [reqErr, setReqErr] = useState<string | null>(null);

  // Formulaire d'édition du club
  const [bookingUrl, setBookingUrl] = useState('');
  const [pricingUrl, setPricingUrl] = useState('');
  const [phone, setPhone] = useState('');
  const [publicEmail, setPublicEmail] = useState('');
  const [openingHours, setOpeningHours] = useState('');
  const [holes, setHoles] = useState('');
  const [membersOnly, setMembersOnly] = useState(false);
  const [prices, setPrices] = useState<PriceRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [savedGolfId, setSavedGolfId] = useState<string | null>(null);
  const [saveErr, setSaveErr] = useState<string | null>(null);

  useEffect(() => {
    const g = sessionQ.data?.golf;
    if (!g) return;
    setBookingUrl(g.bookingUrl ?? '');
    setPricingUrl(g.pricingUrl ?? '');
    setPhone(g.phone ?? '');
    setPublicEmail(g.email ?? '');
    setOpeningHours(g.openingHours ?? '');
    setHoles(g.holes != null ? String(g.holes) : '');
    setMembersOnly(g.access === 'members');
    setPrices(g.prices.length ? g.prices : []);
  }, [sessionQ.data]);

  const sendMagicLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setSending(true);
    setReqErr(null);
    try {
      await api.clubPortalRequest({ golfId: id, email: email.trim(), lang });
      setSentTo(email.trim());
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'error';
      const domains = infoQ.data?.expectedDomains.join(', ') ?? '';
      if (code === 'free_email_not_allowed') setReqErr(t('clubPortal.errFreeEmail'));
      else if (code === 'domain_mismatch') setReqErr(t('clubPortal.errMismatch', { domains }));
      else if (code === 'mail_unavailable') setReqErr(t('clubPortal.errMail'));
      else if (code === 'no_club_domain') setReqErr(t('clubPortal.noDomain'));
      else setReqErr(t('common.error'));
    } finally {
      setSending(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveErr(null);
    try {
      const cleanPrices: PriceRow[] = prices
        .filter((p) => Number.isFinite(Number(p.amount)) && Number(p.amount) > 0)
        .map((p) => ({
          category: p.category,
          season: p.season,
          dayType: p.dayType,
          amount: Number(p.amount),
          currency: p.currency,
          note: p.note?.trim() || null,
          fromDate: p.fromDate?.trim() || null,
          toDate: p.toDate?.trim() || null,
          fromTime: p.fromTime?.trim() || null,
          toTime: p.toTime?.trim() || null,
        }));
      const holesNum = holes.trim() ? Number(holes) : null;
      const res = await api.clubPortalSave({
        token,
        bookingUrl: bookingUrl.trim() || null,
        pricingUrl: pricingUrl.trim() || null,
        phone: phone.trim() || null,
        email: publicEmail.trim() || null,
        openingHours: openingHours.trim() || null,
        holes: holesNum != null && Number.isInteger(holesNum) ? holesNum : null,
        access: membersOnly ? 'members' : null,
        prices: cleanPrices,
      });
      setSavedGolfId(res.golfId);
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'error';
      if (code === 'invalid_opening_hours') setSaveErr(t('clubPortal.errSaveHours'));
      else if (code === 'implausible_price') setSaveErr(t('clubPortal.errSavePrice'));
      else if (code === 'invalid_or_expired_token') setSaveErr(t('clubPortal.errToken'));
      else if (code === 'invalid') setSaveErr(t('clubPortal.errSaveUrl'));
      else setSaveErr(t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  const updateRow = (idx: number, patch: Partial<PriceRow>) => {
    setPrices((rows) => rows.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const backHref = id ? `/golf/${encodeURIComponent(id)}` : '/';
  const goBack = () => {
    if (hasAppHistory()) navigate(-1);
    else navigate(backHref, { replace: true });
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-2xl space-y-4 px-3 pt-[max(0.75rem,var(--gf-safe-top))] pb-14 sm:px-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={goBack}
              className="glass glass-interactive inline-flex h-11 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold whitespace-nowrap sm:px-4"
            >
              <ArrowLeft className="size-4" aria-hidden /> {t('clubPortal.backToGolf')}
            </button>
            <HomeButton />
          </div>
          <Badge tone="green">{t('clubPortal.badge')}</Badge>
        </div>

        {/* Mode B : édition authentifiée par jeton */}
        {token ? (
          savedGolfId ? (
            <GlassCard strong className="space-y-4 p-6 text-center">
              <span className="mx-auto grid size-12 place-items-center rounded-full bg-fairway-700 text-white dark:bg-fairway-300 dark:text-fairway-950">
                <Check className="size-6" aria-hidden />
              </span>
              <h1 className="text-2xl font-semibold">{t('clubPortal.savedTitle')}</h1>
              <p className="text-sm text-muted">{t('clubPortal.savedBody')}</p>
              <div>
                <Link to={`/golf/${encodeURIComponent(savedGolfId)}`} replace className={buttonClass('primary')}>
                  {t('clubPortal.viewGolf')}
                </Link>
              </div>
            </GlassCard>
          ) : sessionQ.isLoading ? (
            <GlassCard className="space-y-3 p-6">
              <div className="skeleton h-6 w-2/3" />
              <div className="skeleton h-12 w-full" />
              <div className="skeleton h-32 w-full" />
            </GlassCard>
          ) : sessionQ.error || !sessionQ.data ? (
            <GlassCard strong className="space-y-4 p-6">
              <Notice tone="error">{t('clubPortal.errToken')}</Notice>
              <Link to={`/gerer/${encodeURIComponent(id)}`} replace className={buttonClass('primary')}>
                {t('clubPortal.sendLink')}
              </Link>
            </GlassCard>
          ) : (
            <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
              <GlassCard strong className="space-y-2 p-5">
                <div className="flex items-center gap-2 text-xs font-semibold text-fairway-700 dark:text-fairway-300">
                  <ShieldCheck className="size-4" aria-hidden />
                  {sessionQ.data.viaAdminInvite
                    ? t('clubPortal.verifiedAdmin')
                    : t('clubPortal.verifiedAs', { email: sessionQ.data.email, domain: sessionQ.data.domain })}
                </div>
                <h1 className="text-2xl font-semibold">{sessionQ.data.golf.name}</h1>
              </GlassCard>

              <GlassCard className="space-y-3.5 p-5">
                <h2 className="text-base font-semibold">{t('clubPortal.sectionLinks')}</h2>
                <label className="block space-y-1 text-xs font-medium text-muted">
                  <span>{t('clubPortal.bookingUrl')}</span>
                  <input
                    type="url"
                    value={bookingUrl}
                    onChange={(e) => setBookingUrl(e.target.value)}
                    placeholder="https://..."
                    className="h-11 w-full rounded-xl border border-[var(--line)] bg-white px-3 text-sm text-ink dark:bg-white/10"
                  />
                  <span className="block text-[11px] font-normal">{t('clubPortal.bookingUrlHint')}</span>
                </label>
                <label className="block space-y-1 text-xs font-medium text-muted">
                  <span>{t('clubPortal.pricingUrl')}</span>
                  <input
                    type="url"
                    value={pricingUrl}
                    onChange={(e) => setPricingUrl(e.target.value)}
                    placeholder="https://..."
                    className="h-11 w-full rounded-xl border border-[var(--line)] bg-white px-3 text-sm text-ink dark:bg-white/10"
                  />
                </label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block space-y-1 text-xs font-medium text-muted">
                    <span>{t('clubPortal.phone')}</span>
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="h-11 w-full rounded-xl border border-[var(--line)] bg-white px-3 text-sm text-ink dark:bg-white/10"
                    />
                  </label>
                  <label className="block space-y-1 text-xs font-medium text-muted">
                    <span>{t('clubPortal.publicEmail')}</span>
                    <input
                      type="email"
                      value={publicEmail}
                      onChange={(e) => setPublicEmail(e.target.value)}
                      className="h-11 w-full rounded-xl border border-[var(--line)] bg-white px-3 text-sm text-ink dark:bg-white/10"
                    />
                  </label>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block space-y-1 text-xs font-medium text-muted">
                    <span>{t('clubPortal.holes')}</span>
                    <input
                      type="number"
                      min="1"
                      max="72"
                      value={holes}
                      onChange={(e) => setHoles(e.target.value)}
                      placeholder="18"
                      className="h-11 w-full rounded-xl border border-[var(--line)] bg-white px-3 text-sm text-ink dark:bg-white/10"
                    />
                  </label>
                  <label className="block space-y-1 text-xs font-medium text-muted">
                    <span>{t('clubPortal.openingHours')}</span>
                    <input
                      type="text"
                      value={openingHours}
                      onChange={(e) => setOpeningHours(e.target.value)}
                      placeholder="Mo-Su 07:30-19:30"
                      className="h-11 w-full rounded-xl border border-[var(--line)] bg-white px-3 text-sm text-ink dark:bg-white/10"
                    />
                  </label>
                </div>
                <label className="flex items-center gap-2 pt-1 text-sm text-ink">
                  <input
                    type="checkbox"
                    checked={membersOnly}
                    onChange={(e) => setMembersOnly(e.target.checked)}
                    className="size-4 rounded accent-fairway-700"
                  />
                  <span>{t('clubPortal.membersOnly')}</span>
                </label>
              </GlassCard>

              <GlassCard className="space-y-3 p-5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-semibold">{t('clubPortal.sectionPrices')}</h2>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setPrices((rows) => [...rows, EMPTY_ROW(rows[0]?.currency ?? 'EUR')])}
                  >
                    <Plus className="size-4" aria-hidden /> {t('clubPortal.addPrice')}
                  </Button>
                </div>

                {prices.length === 0 ? (
                  <p className="text-sm text-muted">{t('clubPortal.noPrices')}</p>
                ) : (
                  <div className="space-y-2.5">
                    {prices.map((row, i) => (
                      <div key={i} className="space-y-2 rounded-2xl border border-[var(--line)] bg-card-2/50 p-3">
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                          <select
                            aria-label={t('clubPortal.category')}
                            value={row.category}
                            onChange={(e) => updateRow(i, { category: e.target.value as PriceCategory })}
                            className="h-10 rounded-xl border border-[var(--line)] bg-white px-2 text-xs font-semibold text-ink sm:col-span-2 dark:bg-white/10"
                          >
                            {PRICE_CATEGORIES.map((cat) => (
                              <option key={cat} value={cat}>{t(`clubPortal.cat_${cat}` as const)}</option>
                            ))}
                          </select>
                          <input
                            type="number"
                            inputMode="decimal"
                            min="0.01"
                            step="any"
                            required
                            value={row.amount || ''}
                            onChange={(e) => updateRow(i, { amount: Number(e.target.value) })}
                            aria-label={t('paid.amount')}
                            className="h-10 rounded-xl border border-[var(--line)] bg-white px-2.5 text-sm font-semibold text-ink tabular-nums dark:bg-white/10"
                          />
                          <div className="flex items-center gap-1.5">
                            <select
                              aria-label={t('paid.currency')}
                              value={row.currency}
                              onChange={(e) => updateRow(i, { currency: e.target.value as Currency })}
                              className="h-10 flex-1 rounded-xl border border-[var(--line)] bg-white px-2 text-xs font-semibold text-ink dark:bg-white/10"
                            >
                              {CURRENCIES.map((c) => (
                                <option key={c} value={c}>{c}</option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => setPrices((rows) => rows.filter((_, idx) => idx !== i))}
                              aria-label={t('clubPortal.removePrice')}
                              className="grid size-10 shrink-0 place-items-center rounded-xl text-muted hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15"
                            >
                              <Trash2 className="size-4" aria-hidden />
                            </button>
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                          <select
                            aria-label={t('clubPortal.dayType')}
                            value={row.dayType}
                            onChange={(e) => updateRow(i, { dayType: e.target.value as PriceRow['dayType'] })}
                            className="h-9 rounded-xl border border-[var(--line)] bg-white px-2 text-xs text-ink dark:bg-white/10"
                          >
                            <option value="all">{t('clubPortal.day_all')}</option>
                            <option value="weekday">{t('clubPortal.day_weekday')}</option>
                            <option value="weekend">{t('clubPortal.day_weekend')}</option>
                          </select>
                          <select
                            aria-label={t('clubPortal.season')}
                            value={row.season}
                            onChange={(e) => updateRow(i, { season: e.target.value as PriceRow['season'] })}
                            className="h-9 rounded-xl border border-[var(--line)] bg-white px-2 text-xs text-ink dark:bg-white/10"
                          >
                            <option value="all">{t('clubPortal.season_all')}</option>
                            <option value="high">{t('clubPortal.season_high')}</option>
                            <option value="low">{t('clubPortal.season_low')}</option>
                          </select>
                          <input
                            type="text"
                            value={row.fromDate ?? ''}
                            onChange={(e) => updateRow(i, { fromDate: e.target.value || null })}
                            placeholder={t('clubPortal.fromDate')}
                            pattern="\d{2}-\d{2}"
                            className="h-9 rounded-xl border border-[var(--line)] bg-white px-2 text-xs text-ink tabular-nums dark:bg-white/10"
                          />
                          <input
                            type="text"
                            value={row.toDate ?? ''}
                            onChange={(e) => updateRow(i, { toDate: e.target.value || null })}
                            placeholder={t('clubPortal.toDate')}
                            pattern="\d{2}-\d{2}"
                            className="h-9 rounded-xl border border-[var(--line)] bg-white px-2 text-xs text-ink tabular-nums dark:bg-white/10"
                          />
                        </div>
                        <input
                          type="text"
                          value={row.note ?? ''}
                          onChange={(e) => updateRow(i, { note: e.target.value })}
                          placeholder={t('clubPortal.note')}
                          className="h-9 w-full rounded-xl border border-[var(--line)] bg-white px-2.5 text-xs text-ink dark:bg-white/10"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </GlassCard>

              {saveErr && <Notice tone="error">{saveErr}</Notice>}

              <Button type="submit" variant="primary" className="h-12 w-full text-base" disabled={saving}>
                {saving ? t('clubPortal.saving') : t('clubPortal.save')}
              </Button>
            </form>
          )
        ) : (
          /* Mode A : présentation & vérification du domaine officiel du club */
          <GlassCard strong className="space-y-5 p-5 sm:p-6">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 text-fairway-700 dark:text-fairway-300">
                <Building2 className="size-5" aria-hidden />
                <span className="text-sm font-semibold">{t('clubPortal.title')}</span>
              </div>
              <h1 className="text-2xl font-semibold leading-tight">
                {infoQ.data ? t('clubPortal.subtitle', { name: infoQ.data.name }) : t('clubPortal.title')}
              </h1>
            </div>

            <ul className="space-y-2 rounded-2xl bg-fairway-50/70 p-4 text-sm text-ink dark:bg-fairway-900/30">
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 size-4 shrink-0 text-fairway-700 dark:text-fairway-300" aria-hidden />
                <span>{t('clubPortal.perk1')}</span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 size-4 shrink-0 text-fairway-700 dark:text-fairway-300" aria-hidden />
                <span>{t('clubPortal.perk2')}</span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 size-4 shrink-0 text-fairway-700 dark:text-fairway-300" aria-hidden />
                <span>{t('clubPortal.perk3')}</span>
              </li>
            </ul>

            {infoQ.isLoading ? (
              <div className="skeleton h-20 w-full rounded-2xl" />
            ) : infoQ.error || !infoQ.data ? (
              <Notice tone="error">{t('detail.notFound')}</Notice>
            ) : !infoQ.data.hasOfficialDomain ? (
              <div className="space-y-3">
                <Notice>{t('clubPortal.noDomain')}</Notice>
                <Link to="/aide" className={buttonClass('primary')}>
                  {t('clubPortal.contactUs')}
                </Link>
              </div>
            ) : sentTo ? (
              <div className="space-y-2 rounded-2xl border border-fairway-500/30 bg-fairway-50 p-4 dark:bg-fairway-900/40">
                <p className="flex items-center gap-2 font-semibold text-fairway-800 dark:text-fairway-200">
                  <Mail className="size-4" aria-hidden /> {t('clubPortal.sentTitle')}
                </p>
                <p className="text-sm text-ink">{t('clubPortal.sentBody', { email: sentTo })}</p>
              </div>
            ) : (
              <form onSubmit={(e) => void sendMagicLink(e)} className="space-y-3">
                <label className="block space-y-1 text-sm font-medium text-ink">
                  <span>{t('clubPortal.emailLabel')}</span>
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t('clubPortal.emailPlaceholder', { domain: infoQ.data.expectedDomains[0] })}
                    className="h-12 w-full rounded-2xl border border-[var(--line)] bg-white px-4 text-base text-ink dark:bg-white/10"
                  />
                  <span className="block text-xs font-normal text-muted">
                    {t('clubPortal.emailHint', { domains: infoQ.data.expectedDomains.join(', ') })}
                  </span>
                </label>
                {reqErr && (
                  <div className="space-y-2">
                    <Notice tone="error">{reqErr}</Notice>
                    <Link to="/aide" className="inline-block text-xs font-semibold text-link hover:underline">
                      {t('clubPortal.contactUs')}
                    </Link>
                  </div>
                )}
                <Button type="submit" variant="primary" className="h-12 w-full text-base" disabled={sending || !email.trim()}>
                  <Mail className="size-4" aria-hidden /> {t('clubPortal.sendLink')}
                </Button>
              </form>
            )}
          </GlassCard>
        )}
      </div>
    </div>
  );
}

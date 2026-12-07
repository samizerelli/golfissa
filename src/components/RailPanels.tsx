import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BookUser, CalendarPlus, Check, ChevronRight, Copy, FileText, Flag, LifeBuoy, Lock, Mail, MessageCircle, MoreHorizontal, QrCode as QrCodeIcon, Search, Share2, ShieldCheck, Smartphone, UserPlus, Wrench, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { downloadIcs } from '../lib/calendar';
import { canPickContact, loadDeviceContacts, mailLink, pickContact, searchDeviceContacts, smsLink, whatsappLink, type ExternalGuest } from '../lib/contacts';
import { isAndroid, isNative, PUBLIC_ORIGIN, registerBackHandler } from '../lib/platform';
import { shareLink } from '../lib/share';
import { useAuth } from '../lib/auth';
import { enablePush, lastPushError, pushState, retryPush, type PushState } from '../lib/push';
import { LANGS, useI18n } from '../i18n';
import { api, ApiError, type Notification, type Outing } from '../lib/api';
import { trackEvent } from '../lib/analytics';
import { FavSyncNote } from './FavSyncNote';
import { useFavorites } from '../lib/favorites';
import { useSettings, type Theme } from '../lib/settings';
import { AccountPanel, Avatar } from './AccountPanel';
import { QrCode } from './QrCode';
import { Badge, Button, buttonClass, cx, haptic, Notice, Segmented } from './ui';
import { useRail } from './ActionRail';
import { todayStr } from '../state/search';
import { ReportButton } from './Moderation';

const row = 'frost flex items-center gap-3 rounded-[20px] p-2.5 pr-3';

/** Profil et réglages réunis : compte (ou invitation à se connecter), puis préférences, partage et liens utiles. */
export function AccountBody({ onNavigate }: { onNavigate: () => void }) {
  const { t } = useI18n();
  return (
    <>
      <AccountPanel />
      <h3 className="px-1 pt-2 text-sm font-semibold tracking-wide text-muted uppercase">{t('nav.settings')}</h3>
      <SettingsBody onNavigate={onNavigate} />
    </>
  );
}

export function FavoritesBody({ onNavigate }: { onNavigate: () => void }) {
  const { t } = useI18n();
  const { favorites, toggle } = useFavorites();
  if (!favorites.length)
    return (
      <div className="space-y-3">
        <p className="text-sm text-muted">{t('fav.empty')}</p>
        <FavSyncNote onNavigate={onNavigate} />
      </div>
    );
  return (
    <>
      <FavSyncNote onNavigate={onNavigate} />
      <ul className="space-y-2">
        {favorites.map((f) => (
          <li key={f.id} className="frost flex items-center gap-3 rounded-[20px] px-3.5 py-2">
            <Link to={`/golf/${encodeURIComponent(f.id)}`} onClick={onNavigate} className="min-w-0 flex-1 truncate font-semibold hover:underline">
              {f.name || t('card.unnamed')}
            </Link>
            <button type="button" onClick={() => toggle(f)} className="grid size-11 place-items-center rounded-full hover:bg-card-2" aria-label={`${t('action.unfavorite')} : ${f.name}`}>
              <X className="size-4" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

const RESP_TONE = { yes: 'green', maybe: 'gold', no: 'red', pending: 'neutral' } as const;

export function shareUrl(token: string) {
  return `${PUBLIC_ORIGIN}/invitation/${token}`;
}

function OutingCard({ o }: { o: Outing }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const respond = useMutation({ mutationFn: (r: 'yes' | 'maybe' | 'no') => api.respondOuting(o.id, r), onSuccess: () => qc.invalidateQueries({ queryKey: ['outings'] }) });
  const cancel = useMutation({ mutationFn: () => api.cancelOuting(o.id), onSuccess: () => qc.invalidateQueries({ queryKey: ['outings'] }) });
  const date = new Date(`${o.date}T12:00:00`).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' });
  const label = (r: string) => t(`out.${r}` as 'out.yes');
  const active = o.status === 'active' && o.date >= todayStr();
  return (
    <li className={cx('frost space-y-2 rounded-[22px] p-4', !active && 'opacity-75')}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-semibold">{o.golf.name}</p>
          <p className="text-sm text-muted tabular-nums">
            {date} · {o.timeFrom}–{o.timeTo}
            {o.holes ? ` · ${t('card.holes', { n: o.holes })}` : ''} · {o.players} {t('s1.players').toLowerCase()}
          </p>
          <p className="text-xs text-muted">{o.isOrganizer ? t('out.mine') : t('out.by', { name: o.organizer.name ?? '—' })}</p>
        </div>
        {o.status === 'cancelled' ? <Badge tone="red">{t('out.cancelled')}</Badge> : !active && <Badge>{t('out.past')}</Badge>}
      </div>
      {o.message && <p className="text-sm whitespace-pre-line">{o.message}</p>}
      <ul className="flex flex-wrap gap-1.5">
        {o.guests.map((g, i) => (
          <li key={g.id ?? i}>
            <Badge tone={RESP_TONE[g.response]}>
              {g.name ?? '—'} · {label(g.response)}
            </Badge>
          </li>
        ))}
      </ul>
      {!o.isOrganizer && active && (
        <div role="group" aria-label={t('out.answer')} className="flex flex-wrap gap-2">
          {(['yes', 'maybe', 'no'] as const).map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={o.myResponse === r}
              onClick={() => respond.mutate(r)}
              className={cx(
                'h-11 rounded-full border px-4 text-sm font-semibold',
                o.myResponse === r ? 'border-fairway-700 bg-fairway-700 text-white dark:bg-fairway-300 dark:text-fairway-950' : 'frost',
              )}
            >
              {label(r)}
            </button>
          ))}
        </div>
      )}
      {active && (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            onClick={() =>
              downloadIcs({
                title: `Golf · ${o.golf.name}`,
                date: o.date,
                timeFrom: o.timeFrom,
                timeTo: o.timeTo,
                location: o.golf.name,
                description: o.message,
                lat: o.golf.lat,
                lon: o.golf.lon,
              })
            }
          >
            <CalendarPlus className="size-4" aria-hidden /> {t('cal.add')}
          </Button>
          {o.isOrganizer && o.shareToken && (
            <Button
              size="sm"
              onClick={async () => {
                const url = shareUrl(o.shareToken!);
                if ((await shareLink({ title: o.golf.name, url })) === 'unsupported') await navigator.clipboard.writeText(url).catch(() => undefined);
              }}
            >
              <Share2 className="size-4" aria-hidden /> {t('out.share')}
            </Button>
          )}
          {o.isOrganizer && (
            <Button size="sm" variant="ghost" onClick={() => confirm(t('out.cancel') + ' ?') && cancel.mutate()}>
              {t('out.cancel')}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

type RoundsTab = 'upcoming' | 'past' | 'cancelled';

export function OutingsBody() {
  const { t, locale } = useI18n();
  const { setOpen } = useRail();
  const [tab, setTab] = useState<RoundsTab>('upcoming');
  const q = useQuery({ queryKey: ['outings'], queryFn: api.outings });
  const bookingsQ = useQuery({ queryKey: ['my-bookings'], queryFn: api.myBookings });
  if (q.isLoading && bookingsQ.isLoading) return <div className="skeleton h-28 w-full rounded-[22px]" aria-hidden />;
  const today = todayStr();
  const unlinkedBookings = (bookingsQ.data ?? []).filter((b) => !b.outingId && (!b.playDate || b.playDate >= today));
  const outings = q.data ?? [];
  if (!outings.length && !unlinkedBookings.length) return <p className="text-sm text-muted">{t('out.empty')}</p>;
  const key = (o: Outing) => o.date + o.timeFrom;
  // Trois onglets : à venir (dont réservations à partager), passées, annulées
  const active = outings.filter((o) => o.status !== 'cancelled');
  const upcoming = active.filter((o) => o.date >= today).sort((a, b) => key(a).localeCompare(key(b)));
  const past = active.filter((o) => o.date < today).sort((a, b) => key(b).localeCompare(key(a)));
  const cancelled = outings.filter((o) => o.status === 'cancelled').sort((a, b) => key(b).localeCompare(key(a)));
  const counts: Record<RoundsTab, number> = { upcoming: upcoming.length + unlinkedBookings.length, past: past.length, cancelled: cancelled.length };
  const list = tab === 'upcoming' ? upcoming : tab === 'past' ? past : cancelled;
  const label = (k: RoundsTab, key: 'out.tabUpcoming' | 'out.tabPast' | 'out.tabCancelled') => (counts[k] ? `${t(key)} (${counts[k]})` : t(key));
  return (
    <>
      <Segmented<RoundsTab>
        label={t('out.title')}
        value={tab}
        onChange={setTab}
        size="sm"
        options={[
          { value: 'upcoming', label: label('upcoming', 'out.tabUpcoming') },
          { value: 'past', label: label('past', 'out.tabPast') },
          { value: 'cancelled', label: label('cancelled', 'out.tabCancelled') },
        ]}
      />
      {tab === 'upcoming' && (
        <>
          {unlinkedBookings.length > 0 && (
            <section className="space-y-2.5">
              <h3 className="text-[13px] font-semibold tracking-wide text-muted uppercase">{t('book.confirmedSection')}</h3>
              <ul className="space-y-2.5">
                {unlinkedBookings.map((b) => {
                  const d = b.playDate ? new Date(`${b.playDate}T12:00:00`).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' }) : null;
                  const params = new URLSearchParams({ booking: b.id });
                  if (b.playDate) params.set('date', b.playDate);
                  if (b.timeFrom) params.set('time', b.timeFrom);
                  if (b.players) params.set('players', String(b.players));
                  return (
                    <li key={b.id} className="frost flex items-center justify-between gap-3 rounded-[20px] p-3.5">
                      <div className="min-w-0">
                        <p className="truncate font-semibold">{b.golfName}</p>
                        <p className="text-xs text-muted tabular-nums">
                          {[d, b.timeFrom, b.players ? `${b.players} ${t('s1.players').toLowerCase()}` : null].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      <Link
                        to={`/inviter/${encodeURIComponent(b.golfId)}?${params.toString()}`}
                        onClick={() => setOpen(null)}
                        className={cx(buttonClass('primary', 'sm'), 'shrink-0')}
                      >
                        <Flag className="size-3.5" aria-hidden /> {t('detail.invite')}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </>
      )}
      {list.length > 0 ? (
        <ul className="space-y-3">
          {list.map((o) => (
            <OutingCard key={o.id} o={o} />
          ))}
        </ul>
      ) : (
        !(tab === 'upcoming' && unlinkedBookings.length > 0) && (
          <p className="text-sm text-muted">{t(tab === 'upcoming' ? 'out.emptyUpcoming' : tab === 'past' ? 'out.emptyPast' : 'out.emptyCancelled')}</p>
        )
      )}
    </>
  );
}

export function FriendsBody() {
  const { t } = useI18n();
  const qc = useQueryClient();
  // Liste toujours à jour quand le panneau est ouvert : une demande acceptée apparaît sans relancer l'app
  const friends = useQuery({ queryKey: ['friends'], queryFn: api.friends, staleTime: 0, refetchInterval: 15_000, refetchOnWindowFocus: true });
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setDebounced(q.trim()), 300);
    return () => clearTimeout(id);
  }, [q]);
  const results = useQuery({ queryKey: ['user-search', debounced], queryFn: () => api.searchUsers(debounced), enabled: debounced.length >= 3 });
  const refresh = () => qc.invalidateQueries({ queryKey: ['friends'] });
  const ask = useMutation({
    mutationFn: api.requestFriend,
    onSuccess: () => {
      trackEvent({ type: 'friend_request' });
      refresh();
    },
  });
  const accept = useMutation({ mutationFn: api.acceptFriend, onSuccess: refresh });
  const remove = useMutation({ mutationFn: api.removeFriend, onSuccess: refresh });
  const [reminded, setReminded] = useState<Record<string, 'sent' | 'recent'>>({});
  const remind = useMutation({
    mutationFn: api.remindFriend,
    onSuccess: (_, id) => {
      haptic(16);
      trackEvent({ type: 'friend_remind' });
      setReminded((prev) => ({ ...prev, [id]: 'sent' }));
    },
    onError: (err, id) => {
      if ((err as ApiError)?.code === 'already_reminded') {
        setReminded((prev) => ({ ...prev, [id]: 'recent' }));
      }
    },
  });
  const known = new Set([...(friends.data?.friends ?? []), ...(friends.data?.outgoing ?? []), ...(friends.data?.incoming ?? [])].map((f) => f.id));
  const hcp = (h: number | null) => (h != null ? t('fr.hcp', { h }) : '');

  // Contacts de l'iPhone : recherche locale directe dès la saisie (aucun envoi du carnet au serveur)
  const [contactsState, setContactsState] = useState<'idle' | 'ok' | 'prompt' | 'denied'>('idle');
  const [deviceContacts, setDeviceContacts] = useState<ExternalGuest[]>([]);
  const [pickedContact, setPickedContact] = useState<ExternalGuest | null>(null);
  const [contactAction, setContactAction] = useState<{ key: string; state: 'checking' | 'sent' | 'invite' } | null>(null);

  useEffect(() => {
    if (!canPickContact()) return;
    void loadDeviceContacts(false).then((res) => {
      setContactsState(res.status);
      if (res.status === 'ok') setDeviceContacts(res.contacts);
    });
  }, []);

  // Dès que l'utilisateur saisit un prénom (≥ 2 lettres) sur iOS, demander l'accès aux contacts si pas encore demandé
  useEffect(() => {
    if (!canPickContact() || contactsState !== 'prompt' || debounced.length < 2) return;
    void loadDeviceContacts(true).then((res) => {
      setContactsState(res.status);
      if (res.status === 'ok') setDeviceContacts(res.contacts);
    });
  }, [debounced, contactsState]);

  const contactMatches = useMemo(() => {
    const matched = searchDeviceContacts(deviceContacts, q);
    if (pickedContact && !matched.some((m) => m.key === pickedContact.key)) {
      return [pickedContact, ...matched];
    }
    return matched;
  }, [deviceContacts, q, pickedContact]);

  // Lien d'invitation personnel : la page propose l'app iPhone ou la création de compte, et vous prévient à l'inscription
  const inviteCode = useQuery({ queryKey: ['invite-code'], queryFn: api.myInviteCode, staleTime: Infinity });
  const inviteUrl = inviteCode.data?.code ? `${PUBLIC_ORIGIN}/rejoindre/${inviteCode.data.code}` : PUBLIC_ORIGIN;
  const appInviteText = t('fr.inviteText', { url: inviteUrl });
  const appInviteSubject = t('fr.inviteSubject');
  const [qrOpen, setQrOpen] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);

  const handleAddContact = async (c: ExternalGuest) => {
    haptic();
    if (c.email) {
      setContactAction({ key: c.key, state: 'checking' });
      try {
        const users = await api.searchUsers(c.email);
        const existing = users[0];
        if (existing) {
          if (!known.has(existing.id)) await ask.mutateAsync(existing.id);
          setContactAction({ key: c.key, state: 'sent' });
          return;
        }
        // Pas encore membre : le serveur garde l'empreinte de l'e-mail pour vous prévenir à son inscription
        void api.recordFriendInvite(c.email).catch(() => undefined);
      } catch {
        /* fallback to external invite */
      }
    }
    setContactAction({ key: c.key, state: 'invite' });
  };

  const openContactPicker = async () => {
    haptic();
    const c = await pickContact();
    if (c) {
      setPickedContact(c);
      void handleAddContact(c);
    }
  };

  return (
    <>
      {/* App iOS : sans notifications activées, on ne voit une demande ou une acceptation qu'en ouvrant l'app */}
      {inApp() && <PushCard hint={t('fr.pushHint')} />}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{t('fr.add')}</h3>
          {canPickContact() && (
            <button
              type="button"
              onClick={() => void openContactPicker()}
              className="inline-flex items-center gap-1 rounded-full bg-card-2 px-2.5 py-1 text-xs font-semibold text-fairway-700 hover:opacity-80 dark:text-fairway-300"
            >
              <BookUser className="size-3.5" aria-hidden /> {t('fr.fromContacts')}
            </button>
          )}
        </div>
        {inviteCode.data?.code && (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  haptic();
                  trackEvent({ type: 'contact_invite', meta: { channel: 'link' } });
                  void shareLink({ title: 'GolFissa', text: appInviteText, url: inviteUrl }).then(async (r) => {
                    if (r === 'unsupported') await navigator.clipboard.writeText(`${appInviteText}`).catch(() => undefined);
                  });
                }}
                className={buttonClass('secondary', 'sm')}
              >
                <Share2 className="size-3.5" aria-hidden /> {t('fr.shareLink')}
              </button>
              <button
                type="button"
                aria-expanded={qrOpen}
                onClick={() => {
                  haptic();
                  if (!qrOpen) trackEvent({ type: 'contact_invite', meta: { channel: 'qr' } });
                  setQrOpen((o) => !o);
                }}
                className={cx(
                  buttonClass(qrOpen ? 'primary' : 'secondary', 'sm'),
                )}
              >
                <QrCodeIcon className="size-3.5" aria-hidden /> {t('fr.qrButton')}
              </button>
            </div>
            {qrOpen && (
              <div className="frost animate-rise flex flex-col items-center gap-2.5 rounded-[22px] p-4 text-center">
                <p className="text-sm font-semibold">{t('fr.qrTitle')}</p>
                <QrCode value={inviteUrl} size={176} label={t('fr.qrTitle')} />
                <p className="max-w-[260px] text-xs text-muted">{t('fr.qrHint')}</p>
                <div className="flex items-center gap-2 text-xs">
                  <span className="rounded-full bg-card-2 px-3 py-1 font-mono font-semibold select-all">{inviteCode.data.code}</span>
                  <button
                    type="button"
                    onClick={() => {
                      haptic();
                      void navigator.clipboard?.writeText(inviteCode.data!.code!).catch(() => undefined);
                      setCodeCopied(true);
                      setTimeout(() => setCodeCopied(false), 2000);
                    }}
                    className="inline-flex items-center gap-1 rounded-full bg-card-2 px-2.5 py-1 font-semibold hover:opacity-80"
                  >
                    {codeCopied ? <Check className="size-3.5 text-fairway-700" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
                    {codeCopied ? t('join.codeCopied') : t('join.copyCode')}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
        <label className="frost flex h-12 items-center gap-2 rounded-full px-4">
          <Search className="size-4 text-muted" aria-hidden />
          <span className="sr-only">{t('fr.add')}</span>
          <input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              if (pickedContact) setPickedContact(null);
            }}
            placeholder={t('fr.searchHint')}
            className="min-w-0 flex-1 bg-transparent text-base focus:outline-none"
          />
          {q && (
            <button type="button" onClick={() => { setQ(''); setPickedContact(null); }} className="text-muted hover:text-ink" aria-label={t('common.close')}>
              <X className="size-4" aria-hidden />
            </button>
          )}
        </label>
        {canPickContact() && contactsState === 'prompt' && q.trim().length > 0 && (
          <button
            type="button"
            onClick={() =>
              void loadDeviceContacts(true).then((res) => {
                setContactsState(res.status);
                if (res.status === 'ok') setDeviceContacts(res.contacts);
              })
            }
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-link hover:underline"
          >
            <BookUser className="size-3.5" aria-hidden /> {t('fr.enableContacts')}
          </button>
        )}
        {debounced.length >= 3 && results.data?.length === 0 && contactMatches.length === 0 && <p className="text-sm text-muted">{t('fr.noResult')}</p>}
        <ul className="space-y-2">
          {results.data?.map((u) => (
            <li key={u.id} className={row}>
              <Avatar src={u.image} name={u.name} size={40} />
              <span className="min-w-0 flex-1 truncate font-medium">{u.name}</span>
              {known.has(u.id) || ask.variables === u.id ? (
                <span className="text-xs text-muted">{t('fr.sent')}</span>
              ) : (
                <Button size="sm" onClick={() => ask.mutate(u.id)}>
                  <UserPlus className="size-4" aria-hidden /> {t('fr.ask')}
                </Button>
              )}
            </li>
          ))}
          {contactMatches.map((c) => {
            const act = contactAction?.key === c.key ? contactAction.state : null;
            return (
              <li key={c.key} className="frost space-y-2 rounded-[20px] p-2.5 pr-3">
                <div className="flex items-center gap-3">
                  <Avatar src={null} name={c.name} size={40} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{c.name}</span>
                    <span className="block truncate text-xs text-muted">{c.email ?? c.phone ?? t('fr.fromContacts')}</span>
                  </span>
                  {act === 'sent' ? (
                    <Badge tone="green">{t('fr.sent')}</Badge>
                  ) : act === 'invite' ? null : (
                    <Button size="sm" onClick={() => void handleAddContact(c)} disabled={act === 'checking'}>
                      <UserPlus className="size-4" aria-hidden /> {t('fr.ask')}
                    </Button>
                  )}
                </div>
                {act === 'invite' && c.email && <p className="pl-1 text-xs text-muted">{t('fr.inviteTracked', { name: c.name || c.email })}</p>}
                {act === 'invite' && (
                  <div className="flex flex-wrap gap-1.5 pl-1">
                    {c.phone && (
                      <a
                        href={whatsappLink(c.phone, appInviteText)}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => trackEvent({ type: 'contact_invite', meta: { channel: 'whatsapp' } })}
                        className={buttonClass('primary', 'sm')}
                      >
                        <MessageCircle className="size-3.5" aria-hidden /> WhatsApp
                      </a>
                    )}
                    {c.phone && (
                      <a
                        href={smsLink(c.phone, appInviteText)}
                        onClick={() => trackEvent({ type: 'contact_invite', meta: { channel: 'sms' } })}
                        className={buttonClass('secondary', 'sm')}
                      >
                        <Smartphone className="size-3.5" aria-hidden /> SMS
                      </a>
                    )}
                    {c.email && (
                      <a
                        href={mailLink(c.email, appInviteSubject, appInviteText)}
                        onClick={() => trackEvent({ type: 'contact_invite', meta: { channel: 'email' } })}
                        className={buttonClass('secondary', 'sm')}
                      >
                        <Mail className="size-3.5" aria-hidden /> E-mail
                      </a>
                    )}
                    {!c.phone && !c.email && (
                      <button
                        type="button"
                        onClick={() => {
                          trackEvent({ type: 'contact_invite', meta: { channel: 'share' } });
                          void shareLink({ title: 'GolFissa', text: appInviteText, url: inviteUrl });
                        }}
                        className={buttonClass('primary', 'sm')}
                      >
                        <Share2 className="size-3.5" aria-hidden /> {t('fr.inviteApp')}
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      {!!friends.data?.incoming.length && (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">{t('fr.requests')}</h3>
          <ul className="space-y-2">
            {friends.data.incoming.map((f) => (
              <li key={f.id} className={row}>
                <Avatar src={f.image} name={f.name} size={40} />
                <span className="min-w-0 flex-1 truncate font-medium">{f.name}</span>
                <Button size="sm" variant="primary" onClick={() => accept.mutate(f.id)}>
                  <Check className="size-4" aria-hidden /> {t('fr.accept')}
                </Button>
                <button type="button" onClick={() => remove.mutate(f.id)} className="grid size-11 place-items-center rounded-full hover:bg-card-2" aria-label={t('fr.decline')}>
                  <X className="size-4" aria-hidden />
                </button>
                <BlockButton id={f.id} name={f.name} onDone={refresh} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">{t('fr.title')}</h3>
        {friends.isLoading && <div className="skeleton h-14 w-full rounded-[20px]" aria-hidden />}
        {friends.data?.friends.length === 0 && <p className="text-sm text-muted">{t('fr.none')}</p>}
        <ul className="space-y-2">
          {friends.data?.friends.map((f) => (
            <li key={f.id} className={row}>
              <Avatar src={f.image} name={f.name} size={40} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{f.name}</span>
                <span className="block text-xs text-muted">{hcp(f.handicapIndex)}</span>
              </span>
              <button
                type="button"
                onClick={() => confirm(`${t('fr.remove')} ${f.name} ?`) && remove.mutate(f.id)}
                className="h-11 px-2 text-sm font-semibold text-red-700 hover:underline dark:text-red-300"
              >
                {t('fr.remove')}
              </button>
              {/* Signaler / Bloquer : exigés par Apple (règle 1.2), rangés dans un menu discret */}
              <FriendMoreMenu id={f.id} name={f.name} onDone={refresh} />
            </li>
          ))}
        </ul>
      </section>

      {!!friends.data?.outgoing.length && (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-muted">{t('fr.outgoing')}</h3>
          <ul className="space-y-2">
            {friends.data.outgoing.map((f) => {
              const st = reminded[f.id];
              const busy = remind.isPending && remind.variables === f.id;
              return (
                <li key={f.id} className={row}>
                  <Avatar src={f.image} name={f.name} size={36} />
                  <span className="min-w-0 flex-1 truncate font-medium">{f.name}</span>
                  {st ? (
                    <Badge tone={st === 'sent' ? 'green' : 'neutral'}>
                      {st === 'sent' ? t('fr.reminded') : t('fr.alreadyReminded')}
                    </Badge>
                  ) : (
                    <Button size="sm" onClick={() => remind.mutate(f.id)} disabled={busy}>
                      <Bell className="size-3.5" aria-hidden /> {t('fr.remind')}
                    </Button>
                  )}
                  <button
                    type="button"
                    onClick={() => remove.mutate(f.id)}
                    className="grid size-9 place-items-center rounded-full text-muted hover:bg-card-2 hover:text-ink"
                    aria-label={t('fr.cancelRequest')}
                    title={t('fr.cancelRequest')}
                  >
                    <X className="size-4" aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <BlockedList />
    </>
  );
}

export function notifText(n: Notification, t: ReturnType<typeof useI18n>['t'], locale: string) {
  const p = n.payload;
  const date = typeof p.date === 'string' ? new Date(`${p.date}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : '';
  const response = typeof p.response === 'string' ? t(`out.${p.response}` as 'out.yes') : '';
  return t(`notif.${n.type}` as 'notif.outing_invite', { name: String(p.name ?? '—'), from: String(p.from ?? '—'), golf: String(p.golf ?? ''), date, response });
}

/** Dans l'app iOS (même si le pont natif répond mal : le diagnostic l'affichera) */
const inApp = () => isNative() || !!(window as { Capacitor?: unknown }).Capacitor;

/** Bloquer un joueur (confirmation, puis rafraîchissement des listes) */
/** Menu « ⋯ » d'un ami : Signaler, Bloquer, Annuler. Se ferme en touchant ailleurs, avec Échap ou « Annuler ». */
function FriendMoreMenu({ id, name, onDone }: { id: string; name: string | null; onDone: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    const unregBack = registerBackHandler(() => {
      setOpen(false);
      return true;
    });
    return () => {
      unregBack();
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={t('fr.more')}
        title={t('fr.more')}
        className="grid size-11 place-items-center rounded-full text-muted hover:bg-card-2 hover:text-ink"
      >
        <MoreHorizontal className="size-5" aria-hidden />
      </button>
      {/* Toucher n'importe où en dehors du menu le referme sans rien faire */}
      {open && <button type="button" aria-label={t('common.cancel')} tabIndex={-1} className="fixed inset-0 z-30 cursor-default" onClick={() => setOpen(false)} />}
      {/* Gardé monté quand il est fermé : la fenêtre « Signaler » (affichée par-dessus) reste ouverte après la fermeture du menu */}
      <div
        className={cx(
          'absolute top-12 right-0 z-40 flex min-w-44 flex-col items-stretch rounded-[16px] border border-line bg-card-solid px-3 py-1 shadow-xl',
          !open && 'hidden',
        )}
        onClick={() => setOpen(false)}
      >
        <ReportButton kind="user" targetId={id} />
        <BlockButton id={id} name={name} onDone={onDone} />
        <button type="button" className="h-11 border-t border-line text-left text-sm text-muted hover:text-ink">
          {t('common.cancel')}
        </button>
      </div>
    </div>
  );
}

function BlockButton({ id, name, onDone }: { id: string; name: string | null; onDone: () => void }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  return (
    <button
      type="button"
      onClick={async () => {
        if (!confirm(t('mod.blockConfirm', { name: name ?? '—' }))) return;
        await api.block(id).catch(() => undefined);
        qc.invalidateQueries({ queryKey: ['blocks'] });
        onDone();
      }}
      className="h-11 px-1 text-xs text-red-700 hover:underline dark:text-red-300"
    >
      {t('mod.block')}
    </button>
  );
}

/** Joueurs bloqués, avec « Débloquer » */
function BlockedList() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['blocks'], queryFn: api.blocks });
  if (!q.data?.length) return null;
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold text-muted">{t('mod.blocked')}</h3>
      <ul className="space-y-1">
        {q.data.map((u) => (
          <li key={u.id} className="flex min-h-11 items-center gap-2 text-sm">
            <span className="min-w-0 flex-1 truncate">{u.name}</span>
            <button
              type="button"
              className="h-11 px-2 text-xs font-medium text-link"
              onClick={async () => {
                await api.unblock(u.id).catch(() => undefined);
                qc.invalidateQueries({ queryKey: ['blocks'] });
              }}
            >
              {t('mod.unblock')}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function NotificationsBody() {
  const { t, locale } = useI18n();
  const { setOpen } = useRail();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['notifications'], queryFn: api.notifications });
  const read = useMutation({ mutationFn: api.readNotifications, onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  // Ouvrir le panneau marque les notifications comme lues (après un court délai pour laisser voir les nouvelles)
  useEffect(() => {
    if (!q.data?.unread) return;
    const id = setTimeout(() => read.mutate(), 2500);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data?.unread]);
  if (q.isLoading) return <div className="skeleton h-16 w-full rounded-[20px]" aria-hidden />;
  if (!q.data?.items.length)
    return (
      <>
        {inApp() && <PushCard />}
        <p className="text-sm text-muted">{t('notif.empty')}</p>
      </>
    );
  return (
    <>
    {inApp() && <PushCard />}
    <ul className="space-y-2" aria-live="polite">
      {q.data.items.map((n) => (
        <li key={n.id}>
          <button
            type="button"
            onClick={() => {
              // Demande d'ami → panneau Amis ; partie → panneau Mes parties
              setOpen(n.type.startsWith('friend_') ? 'friends' : 'outings');
            }}
            className={cx('frost glass-interactive flex w-full items-center gap-2 rounded-[20px] p-3 text-left text-sm', !n.readAt && 'ring-2 ring-glacier-400/70')}
          >
            <span className="min-w-0 flex-1">
              <span className={cx('block', !n.readAt && 'font-semibold')}>{notifText(n, t, locale)}</span>
              <span className="block text-xs text-muted">{new Date(n.createdAt).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
    </>
  );
}

/** App iOS : proposition d'activer les notifications (l'autorisation n'est demandée qu'au clic) */
export function PushCard({ showOn = false, hint }: { showOn?: boolean; hint?: string }) {
  const { t, lang } = useI18n();
  const [state, setState] = useState<PushState | 'busy' | 'error' | 'retrying' | 'retryError' | null>(null);
  useEffect(() => {
    void pushState().then(setState);
  }, []);
  if (state === 'denied') return <Notice>{t(isAndroid() ? 'push.deniedAndroid' : 'push.denied')}</Notice>;
  // Autorisation donnée : on affiche l'état (et l'erreur éventuelle de l'enregistrement, avec « Réessayer »)
  if (state === 'granted' || state === 'retrying' || state === 'retryError') {
    const failed = state === 'retryError' || (state === 'granted' && !!lastPushError);
    if (!failed && !showOn) return null;
    return (
      <div className="frost mb-3 space-y-2 rounded-[20px] p-3">
        <p className="text-sm">{failed ? t('push.error') : t('push.on')}</p>
        {failed && lastPushError && <p className="text-xs text-red-700 dark:text-red-300">({lastPushError})</p>}
        <Button
          size="sm"
          variant="secondary"
          disabled={state === 'retrying'}
          onClick={async () => {
            haptic(10);
            setState('retrying');
            setState(await retryPush(lang).catch(() => 'retryError' as const));
          }}
        >
          <Bell className="size-4" aria-hidden /> {t('push.retry')}
        </Button>
      </div>
    );
  }
  return (
    <div className="frost mb-3 space-y-2 rounded-[20px] p-3">
      <p className="text-sm">{hint ?? t('push.pitch')}</p>
      {state === 'error' && (
        <p className="text-xs text-red-700 dark:text-red-300">
          {t('push.error')} {lastPushError && <span className="opacity-70">({lastPushError})</span>}
        </p>
      )}
      <Button
        size="sm"
        variant="primary"
        disabled={state === 'busy'}
        onClick={async () => {
          haptic(10);
          setState('busy');
          setState(await enablePush(lang).catch(() => 'error' as const));
        }}
      >
        <Bell className="size-4" aria-hidden /> {t('push.enable')}
      </Button>
    </div>
  );
}

/** Fiche App Store de GolFissa : le lien partagé ouvre l'App Store sur iPhone, la page web ailleurs. */
export const APP_STORE_URL = 'https://apps.apple.com/app/golfissa/id6829306363';

/** Faire connaître l'app : feuille de partage (Messages, WhatsApp, Mail…), ou lien copié si le partage n'existe pas. */
export function ShareAppCard() {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const share = async () => {
    haptic();
    const android = isAndroid();
    const targetUrl = android ? PUBLIC_ORIGIN : APP_STORE_URL;
    const text = android ? t('shareApp.messageAndroid', { web: PUBLIC_ORIGIN }) : t('shareApp.message', { web: PUBLIC_ORIGIN });
    if ((await shareLink({ title: 'GolFissa', text, url: targetUrl })) !== 'unsupported') return;
    await navigator.clipboard.writeText(`${text}\n${targetUrl}`).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };
  return (
    <div className="frost flex items-center justify-between gap-3 rounded-[20px] p-3.5">
      <p className="min-w-0 flex-1 text-sm font-semibold">{t('shareApp.title')}</p>
      <Button size="sm" variant="primary" onClick={share} aria-live="polite">
        {copied ? <Check className="size-4" aria-hidden /> : <Share2 className="size-4" aria-hidden />} {copied ? t('shareApp.copied') : t('shareApp.cta')}
      </Button>
    </div>
  );
}

export function SettingsBody({ onNavigate }: { onNavigate: () => void }) {
  const { t, lang, setLang } = useI18n();
  const { theme, setTheme } = useSettings();
  const { user } = useAuth();
  return (
    <>
      {/* App iOS, compte connecté : activer les notifications aussi depuis les Réglages */}
      {isNative() && user && <PushCard showOn />}
      <div className="space-y-4">
        {[
          {
            label: t('settings.language'),
            el: (
              <Segmented
                label={t('settings.language')}
                value={lang}
                onChange={setLang}
                options={LANGS.map((l) => ({
                  value: l,
                  label: { fr: 'Français', en: 'English', es: 'Español', de: 'Deutsch', nl: 'Nederlands' }[l],
                }))}
                size="sm"
                wrap
              />
            ),
          },
          {
            label: t('settings.theme'),
            el: (
              <Segmented<Theme>
                label={t('settings.theme')}
                value={theme}
                onChange={setTheme}
                options={(['system', 'light', 'dark'] as const).map((v) => ({ value: v, label: t(`theme.${v}`) }))}
                size="sm"
              />
            ),
          },
        ].map(({ label, el }) => (
          <div key={label}>
            <p className="mb-1.5 text-sm font-medium">{label}</p>
            <div className="no-scrollbar overflow-x-auto">{el}</div>
          </div>
        ))}
      </div>
      <ShareAppCard />
      <div className="frost overflow-hidden rounded-[20px]">
        <a
          href={`mailto:${CONTACT_EMAIL}`}
          className="flex min-h-12 items-center gap-3 px-4 hover:bg-white/30 dark:hover:bg-white/5"
        >
          <Mail className="size-4 text-muted" aria-hidden />
          <span className="flex-1 text-sm font-medium">{CONTACT_EMAIL}</span>
          <ChevronRight className="size-4 text-muted" aria-hidden />
        </a>
        {[
          { to: '/aide', label: t('nav.help'), Icon: LifeBuoy },
          { to: '/conditions', label: t('nav.terms'), Icon: FileText },
          { to: '/confidentialite', label: t('nav.privacy'), Icon: ShieldCheck },
          { to: '/mentions-legales', label: t('nav.legal'), Icon: Lock },
          // Administration : réservée aux administrateurs connectés sur le site
          ...(!isNative() && user?.role === 'admin' ? [{ to: '/admin', label: t('account.admin'), Icon: Wrench }] : []),
        ].map(({ to, label, Icon }) => (
          <Link key={to} to={to} onClick={onNavigate} className="flex min-h-12 items-center gap-3 px-4 hover:bg-white/30 dark:hover:bg-white/5">
            <Icon className="size-4 text-muted" aria-hidden />
            <span className="flex-1 text-sm font-medium">{label}</span>
            <ChevronRight className="size-4 text-muted" aria-hidden />
          </Link>
        ))}
      </div>
      <p className="pt-1 text-center text-[11px] font-medium text-muted">{t('footer.copyright')}</p>
    </>
  );
}

const CONTACT_EMAIL = 'contact@golfissa.com';

/** Panneau Contact accessible directement depuis le menu vertical (sous Notifications). */
export function ContactBody({ onNavigate }: { onNavigate: () => void }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    haptic();
    try {
      await navigator.clipboard.writeText(CONTACT_EMAIL);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      /* presse-papiers indisponible */
    }
  };
  return (
    <div className="space-y-4">
      <div className="frost space-y-4 rounded-[24px] p-5">
        <div className="flex items-center gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-full bg-fairway-100 text-fairway-700 dark:bg-fairway-900/60 dark:text-fairway-300">
            <Mail className="size-5" aria-hidden />
          </span>
          <div className="min-w-0">
            <a href={`mailto:${CONTACT_EMAIL}`} className="block truncate text-base font-semibold text-link hover:underline">
              {CONTACT_EMAIL}
            </a>
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <a href={`mailto:${CONTACT_EMAIL}`} className={buttonClass('primary') + ' w-full'}>
            <Mail className="size-4" aria-hidden /> {t('contact.write')}
          </a>
          <Button variant="secondary" onClick={copy} className="w-full" aria-live="polite">
            {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}{' '}
            {copied ? t('contact.copied') : t('contact.copy')}
          </Button>
        </div>
      </div>

      <div className="frost overflow-hidden rounded-[20px]">
        <Link to="/aide" onClick={onNavigate} className="flex min-h-12 items-center gap-3 px-4 hover:bg-white/30 dark:hover:bg-white/5">
          <LifeBuoy className="size-4 text-muted" aria-hidden />
          <span className="flex-1 text-sm font-medium">{t('contact.formLink')}</span>
          <ChevronRight className="size-4 text-muted" aria-hidden />
        </Link>
      </div>
    </div>
  );
}

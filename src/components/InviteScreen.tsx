import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CalendarPlus, Check, Copy, Mail, MessageCircle, Minus, Plus, Send, Smartphone } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { GolfSummary } from '../../shared/types';
import { useI18n } from '../i18n';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { linkBookingToOuting } from '../lib/bookingTrack';
import { downloadIcs } from '../lib/calendar';
import { todayStr, useSearch } from '../state/search';
import { Avatar } from './AccountPanel';
import { errorMessage } from './Moderation';
import { Button, buttonClass, cx, haptic, Notice } from './ui';

/** Écran ultra-simple d'invitation après réservation : date, heure exacte du tee time, message, WhatsApp / E-mail en 1 clic. */
export function InviteForm({ golf }: { golf: GolfSummary | null; top?: ReactNode }) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const qc = useQueryClient();
  const { user } = useAuth();
  const { criteria: c } = useSearch();

  const bookingId = searchParams.get('booking');
  const [date, setDate] = useState(() => searchParams.get('date') || c.date);
  const [teeTime, setTeeTime] = useState(() => searchParams.get('time') || c.timeFrom);
  const [players, setPlayers] = useState(() => {
    const p = Number(searchParams.get('players'));
    return Number.isInteger(p) && p >= 1 && p <= 8 ? p : c.players;
  });
  const [copied, setCopied] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const friends = useQuery({ queryKey: ['friends'], queryFn: api.friends, enabled: !!user });
  const friendList = friends.data?.friends ?? [];

  const niceDate = useMemo(
    () => new Date(`${date}T12:00:00`).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' }),
    [date, locale],
  );
  const defaultMessage = useMemo(
    () =>
      golf
        ? t('s3.bookedMessage', {
            golf: golf.name || t('card.unnamed'),
            date: niceDate,
            time: teeTime,
            holes: c.holes === '9' ? t('s3.holes9') : c.holes === '18' ? t('s3.holes18') : '',
            players,
          })
        : '',
    [golf, t, niceDate, teeTime, c.holes, players],
  );
  const [message, setMessage] = useState(defaultMessage);
  const [edited, setEdited] = useState(false);
  useEffect(() => {
    if (!edited) setMessage(defaultMessage);
  }, [defaultMessage, edited]);

  const subject = t('s3.mailSubject', { golf: golf?.name || t('card.unnamed') });
  const shareBody = message.trim() || defaultMessage;

  // Fin estimée (+4 h pour le fichier calendrier .ics)
  const endTime = useMemo(() => {
    const [h, m] = teeTime.split(':').map(Number);
    const endH = Math.min(23, (h || 9) + 4);
    return `${String(endH).padStart(2, '0')}:${String(m || 0).padStart(2, '0')}`;
  }, [teeTime]);

  const sendInApp = useMutation({
    mutationFn: () =>
      api.createOuting({
        golfId: golf!.id,
        golfName: golf!.name || t('card.unnamed'),
        golfLat: golf!.lat,
        golfLon: golf!.lon,
        date,
        timeFrom: teeTime,
        timeTo: endTime,
        holes: c.holes === 'any' ? null : (Number(c.holes) as 9 | 18),
        players,
        message: shareBody || null,
        friendIds: [...selected],
      }),
    onSuccess: (created) => {
      haptic(20);
      if (bookingId && created?.id) {
        void linkBookingToOuting(bookingId, created.id);
      }
      qc.invalidateQueries({ queryKey: ['outings'] });
      qc.invalidateQueries({ queryKey: ['my-bookings'] });
    },
  });

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      haptic();
      return n;
    });

  return (
    <div className="space-y-4 pb-4">
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="glass glass-interactive grid size-11 shrink-0 place-items-center rounded-full"
          aria-label={t('nav.back')}
        >
          <ArrowLeft className="size-5" aria-hidden />
        </button>
        <div className="min-w-0">
          <h1 className="text-[22px] leading-tight">{t('detail.invite')}</h1>
          {golf && <p className="truncate text-sm text-muted">{golf.name}</p>}
        </div>
      </div>

      {/* Date + heure exacte du tee time + joueurs */}
      <div className="grid grid-cols-2 gap-2.5">
        <label className="flex flex-col text-xs font-semibold tracking-wide text-muted uppercase">
          {t('search.date')}
          <input
            type="date"
            min={todayStr()}
            value={date}
            onChange={(e) => e.target.value && setDate(e.target.value)}
            className="frost mt-1.5 h-12 rounded-[16px] px-3 text-base font-normal text-ink normal-case"
          />
        </label>
        <label className="flex flex-col text-xs font-semibold tracking-wide text-muted uppercase">
          {t('s3.teeTime')}
          <input
            type="time"
            step={300}
            value={teeTime}
            onChange={(e) => e.target.value && setTeeTime(e.target.value)}
            className="frost mt-1.5 h-12 rounded-[16px] px-3 text-base font-normal text-ink normal-case"
          />
        </label>
      </div>

      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold tracking-wide text-muted uppercase">{t('book.players')}</span>
        <div className="frost inline-flex items-center gap-1 rounded-full p-1">
          <button
            type="button"
            onClick={() => setPlayers((p) => Math.max(1, p - 1))}
            disabled={players <= 1}
            className="grid size-10 place-items-center rounded-full disabled:opacity-40"
            aria-label="−1"
          >
            <Minus className="size-4" aria-hidden />
          </button>
          <output className="w-8 text-center text-base font-semibold tabular-nums">{players}</output>
          <button
            type="button"
            onClick={() => setPlayers((p) => Math.min(8, p + 1))}
            disabled={players >= 8}
            className="grid size-10 place-items-center rounded-full disabled:opacity-40"
            aria-label="+1"
          >
            <Plus className="size-4" aria-hidden />
          </button>
        </div>
      </div>

      {/* Message pré-rempli, modifiable en 1 geste */}
      <label className="block text-xs font-semibold tracking-wide text-muted uppercase">
        {t('s3.message')}
        <textarea
          value={message}
          onChange={(e) => {
            setEdited(true);
            setMessage(e.target.value);
          }}
          rows={3}
          maxLength={600}
          className="frost mt-1.5 w-full rounded-[16px] px-3.5 py-2.5 text-base font-normal tracking-normal text-ink normal-case"
        />
      </label>

      {/* Envoi direct en 1 geste : WhatsApp + E-mail (sans compte requis) */}
      <div className="grid grid-cols-2 gap-2.5">
        <a
          href={`https://wa.me/?text=${encodeURIComponent(shareBody)}`}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => haptic()}
          className={cx(buttonClass('primary'), 'h-13 w-full text-base')}
        >
          <MessageCircle className="size-5" aria-hidden /> {t('s3.whatsapp')}
        </a>
        <a
          href={`mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(shareBody)}`}
          onClick={() => haptic()}
          className={cx(buttonClass('secondary'), 'h-13 w-full text-base font-semibold')}
        >
          <Mail className="size-5" aria-hidden /> {t('s3.email')}
        </a>
      </div>

      {/* Actions secondaires compactes sur 1 ligne : SMS · Copier · Calendrier */}
      <div className="flex gap-2">
        <a href={`sms:?&body=${encodeURIComponent(shareBody)}`} className={cx(buttonClass('secondary', 'sm'), 'h-11 flex-1')}>
          <Smartphone className="size-4" aria-hidden /> {t('s3.sms')}
        </a>
        <button
          type="button"
          onClick={async () => {
            await navigator.clipboard.writeText(shareBody).catch(() => undefined);
            haptic();
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }}
          className={cx(buttonClass('secondary', 'sm'), 'h-11 flex-1')}
        >
          <Copy className="size-4" aria-hidden /> {copied ? t('s3.copied') : t('s3.copy')}
        </button>
        {golf && (
          <button
            type="button"
            onClick={() => {
              haptic();
              downloadIcs({
                title: `Golf · ${golf.name || t('card.unnamed')}`,
                date,
                timeFrom: teeTime,
                timeTo: endTime,
                location: golf.name || '',
                description: shareBody,
                lat: golf.lat,
                lon: golf.lon,
              });
            }}
            className={cx(buttonClass('secondary', 'sm'), 'h-11 flex-1')}
          >
            <CalendarPlus className="size-4" aria-hidden /> .ics
          </button>
        )}
      </div>

      {/* Amis GolFissa (uniquement si connecté et déjà des amis dans l'app) */}
      {user && friendList.length > 0 && (
        <section className="space-y-2.5 border-t border-line pt-3">
          <h2 className="text-xs font-semibold tracking-wide text-muted uppercase">{t('s3.friends')}</h2>
          <ul className="space-y-1.5">
            {friendList.map((f) => {
              const on = selected.has(f.id);
              return (
                <li key={f.id}>
                  <label className={cx('frost flex min-h-12 cursor-pointer items-center gap-2.5 rounded-[18px] px-3 py-2 transition-shadow', on && 'shadow-[0_0_0_2px_#1f5d4a]')}>
                    <Avatar src={f.image} name={f.name} size={34} />
                    <span className="min-w-0 flex-1 truncate font-medium">{f.name}</span>
                    <input type="checkbox" checked={on} onChange={() => toggle(f.id)} className="sr-only" />
                    <span
                      className={cx(
                        'grid size-6 place-items-center rounded-full border-2 transition-colors',
                        on ? 'border-fairway-700 bg-fairway-700 text-white' : 'border-[var(--line)]',
                      )}
                      aria-hidden
                    >
                      {on && <Check className="size-3.5" />}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          {sendInApp.isSuccess && <Notice>{t('s3.sentTitle')}</Notice>}
          {sendInApp.isError && <Notice tone="error">{errorMessage(sendInApp.error, t, 's3.error')}</Notice>}
          {selected.size > 0 && (
            <Button
              type="button"
              variant="primary"
              disabled={!golf || sendInApp.isPending}
              onClick={() => sendInApp.mutate()}
              className="h-12 w-full"
            >
              <Send className="size-4" aria-hidden /> {t('s3.notifyInApp')} ({selected.size})
            </Button>
          )}
        </section>
      )}
    </div>
  );
}

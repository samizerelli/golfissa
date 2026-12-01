/**
 * Invités hors de l'app : contact choisi dans le carnet d'adresses de l'iPhone, ou nom saisi à la main.
 * Le contact n'est jamais envoyé au serveur, sauf son e-mail (pour retrouver un compte GolFissa et le prévenir dans l'app).
 */
import { internationalDigits } from './links';
import { isNative } from './platform';

export interface ExternalGuest {
  key: string;
  name: string;
  phone: string | null;
  email: string | null;
}

/** Indicatif du pays de l'appareil (fr-CH → 41), pour compléter un numéro local du carnet (079…, 06…, 612…). */
const COUNTRY_CODES: Record<string, string> = {
  CH: '41', FR: '33', ES: '34', BE: '32', LU: '352', GB: '44', IE: '353', DE: '49', AT: '43', IT: '39', PT: '351', NL: '31', US: '1', CA: '1', MA: '212', DZ: '213', TN: '216',
};

function deviceCountryCode() {
  for (const l of navigator.languages ?? [navigator.language]) {
    const region = l.split('-')[1]?.toUpperCase();
    if (region && COUNTRY_CODES[region]) return COUNTRY_CODES[region];
  }
  return null;
}

/** Numéro au format international en chiffres (pour wa.me), ou null si on ne peut pas le deviner. */
export function phoneDigits(phone: string | null) {
  if (!phone) return null;
  const intl = internationalDigits(phone);
  if (intl) return intl;
  const digits = phone.replace(/\D/g, '');
  const cc = deviceCountryCode();
  if (!cc || digits.length < 6) return null;
  return cc + digits.replace(/^0/, '');
}

/** Ce que l'utilisateur a tapé : un e-mail, un numéro ou un nom. */
export function guestFromInput(raw: string): ExternalGuest | null {
  const v = raw.trim();
  if (!v) return null;
  const key = `typed-${Date.now()}`;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return { key, name: v.split('@')[0], phone: null, email: v.toLowerCase() };
  if (/^\+?[\d\s().-]{6,}$/.test(v)) return { key, name: v, phone: v, email: null };
  return { key, name: v, phone: null, email: null };
}

export const canPickContact = () => isNative();

let cachedDeviceContacts: ExternalGuest[] | null = null;

function mapContact(c: {
  contactId: string;
  name?: { display?: string | null; given?: string | null; family?: string | null } | null;
  phones?: { type?: string; number?: string | null }[] | null;
  emails?: { address?: string | null }[] | null;
}): ExternalGuest | null {
  const phones = c.phones ?? [];
  const phone = (phones.find((p) => p.type === 'mobile') ?? phones[0])?.number?.trim() || null;
  const email = c.emails?.find((e) => e.address?.trim())?.address?.trim().toLowerCase() || null;
  const name = c.name?.display?.trim() || [c.name?.given, c.name?.family].filter(Boolean).join(' ').trim() || phone || email || '';
  if (!name) return null;
  return { key: `contact-${c.contactId}`, name, phone, email };
}

/**
 * Lit les contacts de l'iPhone localement (en mémoire uniquement, jamais envoyés au serveur).
 * Si `requestIfNeeded` est faux, ne déclenche pas la pop-up iOS si la permission n'est pas encore accordée.
 */
export async function loadDeviceContacts(requestIfNeeded = false): Promise<{ status: 'ok' | 'prompt' | 'denied'; contacts: ExternalGuest[] }> {
  if (!isNative()) return { status: 'denied', contacts: [] };
  if (cachedDeviceContacts) return { status: 'ok', contacts: cachedDeviceContacts };
  const { Contacts } = await import('@capacitor-community/contacts');
  try {
    let perm = (await Contacts.checkPermissions()).contacts;
    if (perm !== 'granted' && perm !== 'limited') {
      if (!requestIfNeeded) return { status: perm === 'denied' ? 'denied' : 'prompt', contacts: [] };
      perm = (await Contacts.requestPermissions()).contacts;
      if (perm !== 'granted' && perm !== 'limited') return { status: 'denied', contacts: [] };
    }
    const { contacts } = await Contacts.getContacts({ projection: { name: true, phones: true, emails: true } });
    const list = contacts
      .map(mapContact)
      .filter((x): x is ExternalGuest => !!x && Boolean(x.phone || x.email || x.name))
      .sort((a, b) => a.name.localeCompare(b.name));
    cachedDeviceContacts = list;
    return { status: 'ok', contacts: list };
  } catch {
    return { status: 'denied', contacts: [] };
  }
}

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function searchDeviceContacts(contacts: ExternalGuest[], query: string, limit = 10): ExternalGuest[] {
  const q = fold(query.trim());
  if (q.length < 2) return [];
  const digits = query.replace(/\D/g, '');
  return contacts
    .filter((c) => {
      if (fold(c.name).includes(q)) return true;
      if (c.email && fold(c.email).includes(q)) return true;
      if (digits.length >= 3 && c.phone && c.phone.replace(/\D/g, '').includes(digits)) return true;
      return false;
    })
    .slice(0, limit);
}

/** Ouvre le carnet d'adresses de l'iPhone et renvoie le contact choisi (mobile de préférence), ou null si annulé. */
export async function pickContact(): Promise<ExternalGuest | null> {
  const { Contacts } = await import('@capacitor-community/contacts');
  try {
    const { contact: c } = await Contacts.pickContact({ projection: { name: true, phones: true, emails: true } });
    return mapContact(c);
  } catch {
    // Annulé, ou accès aux contacts refusé
    return null;
  }
}

/** Lien WhatsApp vers la conversation de la personne (message prêt), ou choix du contact dans WhatsApp sans numéro. */
export function whatsappLink(phone: string | null, text: string) {
  const d = phoneDigits(phone);
  return `https://wa.me/${d ?? ''}?text=${encodeURIComponent(text)}`;
}

export function smsLink(phone: string | null, text: string) {
  return `sms:${phone ? phone.replace(/[^\d+]/g, '') : ''}${'&'}body=${encodeURIComponent(text)}`;
}

export function mailLink(email: string, subject: string, text: string) {
  return `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
}

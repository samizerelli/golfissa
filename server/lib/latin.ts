import anyAscii from 'any-ascii';
import { isLatin } from '../services/osm.ts';

/**
 * Termes de golf traduits en anglais avant translittération (le reste du nom est translittéré).
 * Ordre : du plus long au plus court pour éviter qu'un terme court ne masque un terme composé.
 */
const TERMS: [RegExp, string][] = [
  // Thaï
  [/คันทรี\s*คลับ/g, 'Country Club'],
  [/กอล์ฟ\s*คลับ/g, 'Golf Club'],
  [/สนามกอล์ฟ/g, 'Golf Course'],
  [/กอล์ฟ/g, 'Golf'],
  // Japonais
  [/カント?リー\s*(倶楽部|クラブ)/g, 'Country Club'],
  [/カンツリー\s*(倶楽部|クラブ)/g, 'Country Club'],
  [/ゴルフ\s*(倶楽部|クラブ)/g, 'Golf Club'],
  [/ゴルフ\s*(場|コース)/g, 'Golf Course'],
  [/ゴルフ/g, 'Golf'],
  // Chinois
  [/(高尔夫|高爾夫)(球会|球會|俱乐部|俱樂部)/g, 'Golf Club'],
  [/(高尔夫|高爾夫)(球场|球場)/g, 'Golf Course'],
  [/(高尔夫|高爾夫)/g, 'Golf'],
  // Coréen
  [/컨트리\s*클럽/g, 'Country Club'],
  [/골프\s*클럽/g, 'Golf Club'],
  [/골프장/g, 'Golf Course'],
  [/골프/g, 'Golf'],
  // Arabe
  [/نادي\s+(.+?)\s+لل?غولف/g, '$1 Golf Club'],
  [/ملعب\s+(.+?)\s+لل?غولف/g, '$1 Golf Course'],
  [/نادي\s+ال?غولف/g, 'Golf Club'],
  [/ملعب\s+ال?غولف/g, 'Golf Course'],
  [/غولف|جولف/g, 'Golf'],
  // Russe / cyrillique
  [/гольф[-\s]*клуб/gi, 'Golf Club'],
  [/гольф/gi, 'Golf'],
];

const ENGLISH = new Set(['Golf', 'Club', 'Course', 'Country']);
const titleCase = (s: string) =>
  s
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (ENGLISH.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
    .join(' ');

/**
 * Nom lisible dans le monde entier (caractères latins) : inchangé s'il est déjà latin, sinon termes de golf
 * traduits en anglais et reste du nom translittéré (« สนามกอล์ฟกานตรัตน์ » → « Kantratn Golf Course »).
 */
export function toLatinName(name: string): string {
  if (!name || isLatin(name)) return name;
  let s: string = String(name);
  for (const [re, en] of TERMS) s = s.replace(re, ` ${en} `);
  const words = titleCase(anyAscii(s).replace(/[^A-Za-z0-9&'.\- ]+/g, ' '));
  // Les mots anglais (Golf Course, Golf Club…) placés en fin de nom, comme en anglais
  const parts = words.split(' ');
  const head = parts.filter((w) => !ENGLISH.has(w));
  const tail = parts.filter((w) => ENGLISH.has(w));
  const out = [...head, ...[...new Set(tail.join(' ').match(/Country Club|Golf Club|Golf Course|Golf/g) ?? [])].slice(0, 1)].join(' ').trim();
  return out || name;
}

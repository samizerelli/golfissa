/**
 * Noms latins des golfs japonais en romaji (Hepburn), au lieu du pinyin chinois.
 *
 * any-ascii (server/lib/latin.ts, utilisé par fetch-world-osm) lit les kanji comme du chinois :
 * « 神戸GC » devenait « Shenhugc ». À relancer après chaque nouvel import OSM du Japon.
 * Ordre des sources : nom latin d'OSM (inchangé) > name:ja-Latn / name:ja_rm > nom latin entre parenthèses
 * > libellé anglais Wikidata (CC0) > lecture kana (name:ja-Hira) > lecture automatique des kanji (kuroshiro,
 * dictionnaire libre ; peut se tromper sur un nom propre rare) > corrections manuelles prouvées par le domaine du club.
 *
 * Usage (dépendances installées hors du projet, aucun ajout à package.json) :
 *   mkdir /tmp/jp && cd /tmp/jp && npm i kuroshiro@1.2.0 kuroshiro-analyzer-kuromoji@1.1.0 any-ascii
 *   osm.json  = Overpass : [out:json];area["ISO3166-1"="JP"][admin_level=2]->.jp;nwr["leisure"="golf_course"](area.jp);out tags center;
 *   wen.json  = Wikidata SPARQL : libellés anglais (rdfs:label @en) des QID du tag wikidata de osm.json
 *   cp <repo>/scripts/fix-jp-names.mjs . && node fix-jp-names.mjs <repo>/server/data/world-golfs.ndjson.gz
 *   → changes.jsonl (id, nom japonais, ancien, nouveau, source), puis appliquer au répertoire et monter WORLD_DATA_VERSION.
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import anyAscii from 'any-ascii';
import Kuroshiro from 'kuroshiro';
import KuromojiAnalyzer from 'kuroshiro-analyzer-kuromoji';
const [, , WORLD] = process.argv;
const K = new (Kuroshiro.default ?? Kuroshiro)();
await K.init(new (KuromojiAnalyzer.default ?? KuromojiAnalyzer)());

const isLatin = (s) => !!s && !/[^\u0000-ɏḀ-ỿ -⁯₠-⃏’‘“”]/.test(s);
const PREF = ['name:en', 'int_name', 'official_name:en', 'short_name:en', 'name:fr', 'name:es', 'name:de', 'name:it', 'name:pt', 'name:nl', 'alt_name:en'];
function latinAlt(t) {
  if (isLatin(t.name?.trim())) return t.name.trim();
  for (const k of PREF) if (isLatin(t[k]?.trim())) return t[k].trim();
  for (const [k, v] of Object.entries(t)) if (/^name:[a-z]{2,3}$/.test(k) && isLatin(v?.trim())) return v.trim();
  return null;
}
const TERMS = [
  [/カント?リー\s*(倶楽部|クラブ)|カンツリー\s*(倶楽部|クラブ)/g, ' Country Club '],
  [/ゴルフ\s*(倶楽部|クラブ)/g, ' Golf Club '],
  [/ゴルフ\s*(場|コース)/g, ' Golf Course '],
  [/ゴルフ\s*リンクス/g, ' Golf Links '],
  [/ゴルフ/g, ' Golf '],
  [/カント?リー|カンツリー/g, ' Country '],
  [/倶楽部|クラブ/g, ' Club '],
  [/コース/g, ' Course '],
  [/リゾート/g, ' Resort '],
  [/ホテル/g, ' Hotel '],
  [/インターナショナル/g, ' International '],
  [/ロイヤル/g, ' Royal '],
  [/グリーン/g, ' Green '],
  [/センター/g, ' Center '],
  [/パーク/g, ' Park '],
  [/スタジアム/g, ' Stadium '],
  [/ガーデン/g, ' Garden '],
  [/ヒルズ/g, ' Hills '],
  [/ヒル/g, ' Hill '],
  [/レイクサイド/g, ' Lakeside '],
  [/レイク/g, ' Lake '],
  [/[ヴビ]レッジ/g, ' Village '],
  [/ハイランド/g, ' Highland '],
  [/クラシック/g, ' Classic '],
  [/オーシャン/g, ' Ocean '],
  [/リンクス/g, ' Links '],
  [/国際/g, ' Kokusai '],
  [/(?<![A-Za-z])CC(?![A-Za-z])/g, ' Country Club '],
  [/(?<![A-Za-z])GC(?![A-Za-z])/g, ' Golf Club '],
  [/(?<![A-Za-z])G\.C\.?/g, ' Golf Club '],
];
const strip = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
const title = (s) => s.split(/\s+/).filter(Boolean).map((w) => (/^(Golf|Club|Course|Country|Links|Resort|Hotel)$/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
async function romaji(jp) {
  let s = jp.normalize('NFKC').replace(/[（(].*?[)）]/g, ' ').replace(/[・･]/g, ' ');
  for (const [re, en] of TERMS) s = s.replace(re, en);
  // Écritures séparées : un bloc latin collé à des kanji (« 玉名CC ») devient un mot à part
  s = s.replace(/([\x21-\x7e]+)/g, ' $1 ');
  const parts = [];
  for (const chunk of s.split(/(\s+)/)) {
    if (!chunk.trim()) continue;
    if (/^[\x20-\x7e]+$/.test(chunk)) parts.push(chunk);
    else parts.push(strip(await K.convert(chunk, { to: 'romaji', mode: 'normal', romajiSystem: 'hepburn' })));
  }
  return title(anyAscii(parts.join(' ')).replace(/[^A-Za-z0-9&'.\- ]+/g, ' ').replace(/\s+/g, ' ').trim());
}

const els = JSON.parse(fs.readFileSync('osm.json', 'utf8')).elements;
const wen = new Map(JSON.parse(fs.readFileSync('wen.json', 'utf8')).results.bindings.map((b) => [b.c.value.split('/').pop(), b.en.value]));
const tagsById = new Map(els.map((e) => [`osm-${e.type[0]}${e.id}`, e.tags ?? {}]));
const world = zlib.gunzipSync(fs.readFileSync(WORLD)).toString().trim().split('\n').map((l) => JSON.parse(l));
// Lecture vérifiée sur le domaine officiel du club (kuroshiro donnait Mita, Asahi, Minamiyama, Azumakenshuga)
const OVERRIDES = {
  'osm-w134892461': 'Sanda Golf Club', // sanda-golf.com
  'osm-w571943097': 'Choyo Country Club', // choyo-cc.jp
  'osm-r7493455': 'Nanzan Country Club', // nanzan-cc.com
  'osm-w707195931': 'Token Shuga Country Club', // token-shuga.com
};
const out = [];
for (const w of world) {
  const t = tagsById.get(w.id);
  if (!t || !t.name || latinAlt(t)) continue; // nom latin déjà fourni par OSM : inchangé
  let name = null, source = null;
  for (const k of ['name:ja-Latn', 'name:ja_rm']) if (!name && isLatin(t[k]?.trim())) { name = t[k].trim(); source = k; }
  // Nom latin déjà écrit entre parenthèses dans le nom japonais : « 阿騎野ゴルフ倶楽部 (Akino Golf Club) »
  const paren = t.name.normalize('NFKC').match(/[(]([^()]*[A-Za-z]{3}[^()]*)[)]/)?.[1]?.trim();
  if (!name && paren && isLatin(paren)) { name = paren.replace(/\bG\.C\.?$/i, 'Golf Club'); source = 'parenthèses'; }
  if (!name && t.wikidata && wen.get(t.wikidata)) { name = wen.get(t.wikidata); source = 'wikidata:en'; }
  if (!name && (t['name:ja-Hira'] || t['name:ja_kana'])) {
    // Lecture exacte en kana, mais on garde les termes golf (ゴルフ, クラブ…) de la forme écrite
    name = await romaji(t['name:ja-Hira'] || t['name:ja_kana']);
    source = 'kana';
  }
  if (!name && OVERRIDES[w.id]) { name = OVERRIDES[w.id]; source = 'domaine officiel'; }
  if (!name) { name = await romaji(t.name); source = 'kuroshiro'; }
  if (!name || name.length < 2 || name === w.name) continue;
  out.push({ id: w.id, ja: t.name, old: w.name, new: name, source });
}
fs.writeFileSync('changes.jsonl', out.map((o) => JSON.stringify(o)).join('\n') + '\n');
const c = {}; for (const o of out) c[o.source] = (c[o.source] ?? 0) + 1;
console.log(out.length, c);

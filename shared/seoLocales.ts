/**
 * Configuration et gabarits SEO multilingues (12 langues) partagés entre :
 * - l'Edge Function Netlify (`netlify/edge-functions/og-meta.ts`),
 * - le générateur d'index de sitemaps (`server/routes/seo.ts`),
 * - l'application React (`src/lib/seo.ts`, `MapLayout`, `DestinationPage`, `GolfPage`).
 *
 * Règle produit : seuls les gabarits sont traduits. Aucune donnée ni aucun prix n'est inventé ;
 * les tarifs restent toujours exprimés dans la devise du club.
 */

export const SEO_LOCALES = ['fr', 'en', 'es', 'pt', 'de', 'nl', 'zh', 'ja', 'ko', 'sv', 'da', 'nb'] as const;
export type SeoLocale = (typeof SEO_LOCALES)[number];

/** Langues servies avec un préfixe dans l'URL (le français reste sans préfixe). */
export const SEO_PREFIX_LOCALES = ['en', 'es', 'pt', 'de', 'nl', 'zh', 'ja', 'ko', 'sv', 'da', 'nb'] as const;
export type SeoPrefixLocale = (typeof SEO_PREFIX_LOCALES)[number];

export type ExtraSeoLocale = 'pt' | 'de' | 'nl' | 'zh' | 'ja' | 'ko' | 'sv' | 'da' | 'nb';

/** Langue internationale par défaut pour `<link rel="alternate" hreflang="x-default">`. */
export const X_DEFAULT_LOCALE: SeoLocale = 'en';

export const SEO_LOCALE_SET = new Set<string>(SEO_LOCALES);
const PREFIX_SET = new Set<string>(SEO_PREFIX_LOCALES);

export const OG_LOCALE_MAP: Record<SeoLocale, string> = {
  fr: 'fr_FR',
  en: 'en_US',
  es: 'es_ES',
  pt: 'pt_PT',
  de: 'de_DE',
  nl: 'nl_NL',
  zh: 'zh_CN',
  ja: 'ja_JP',
  ko: 'ko_KR',
  sv: 'sv_SE',
  da: 'da_DK',
  nb: 'nb_NO',
};

export function isSeoLocale(v: string): v is SeoLocale {
  return SEO_LOCALE_SET.has(v);
}

/** Construit le chemin canonique pour une langue et un chemin de base (`/`, `/golfs`, `/golfs/marbella`, `/golf/osm-…`). */
export function localizedPath(locale: SeoLocale, basePath: string): string {
  const clean = basePath === '/' ? '/' : `/${basePath.replace(/^\/+|\/+$/g, '')}`;
  if (locale === 'fr') return clean;
  return clean === '/' ? `/${locale}` : `/${locale}${clean}`;
}

/** Extrait la langue SEO et le chemin de base sans préfixe depuis un `pathname`. */
export function parseLocalizedPath(pathname: string): { locale: SeoLocale; basePath: string; hasPrefix: boolean } {
  const clean = pathname === '/' ? '/' : pathname.replace(/\/+$/, '') || '/';
  const match = clean.match(/^\/([a-z]{2})(?:\/(.*))?$/);
  if (match && PREFIX_SET.has(match[1])) {
    const locale = match[1] as SeoPrefixLocale;
    const rest = match[2] ? `/${match[2]}` : '/';
    return { locale, basePath: rest, hasPrefix: true };
  }
  return { locale: 'fr', basePath: clean, hasPrefix: false };
}

/** Construit les 13 liens `hreflang` réciproques (12 langues + `x-default`). */
export function buildHreflangs(origin: string, basePath: string): { hreflang: string; href: string }[] {
  const baseOrigin = origin.replace(/\/+$/, '');
  const list: { hreflang: string; href: string }[] = SEO_LOCALES.map((loc) => ({
    hreflang: loc,
    href: `${baseOrigin}${localizedPath(loc, basePath)}`,
  }));
  list.push({
    hreflang: 'x-default',
    href: `${baseOrigin}${localizedPath(X_DEFAULT_LOCALE, basePath)}`,
  });
  return list;
}

/** Noms localisés des 38 destinations phares pour les 9 langues supplémentaires (FR/EN/ES proviennent de `shared/destinations.ts`). */
export const DESTINATION_NAMES: Record<string, Record<ExtraSeoLocale, string>> = {
  marbella: {
    pt: 'Marbella e Costa del Sol',
    de: 'Marbella & Costa del Sol',
    nl: 'Marbella & Costa del Sol',
    zh: '马贝拉和太阳海岸',
    ja: 'マルベージャ＆コスタ・デル・ソル',
    ko: '마르베야 & 코스타 델 솔',
    sv: 'Marbella & Costa del Sol',
    da: 'Marbella & Costa del Sol',
    nb: 'Marbella & Costa del Sol',
  },
  algarve: {
    pt: 'Algarve (Vilamoura e Faro)',
    de: 'Algarve (Vilamoura & Faro)',
    nl: 'Algarve (Vilamoura & Faro)',
    zh: '阿尔加维（维拉摩拉和法鲁）',
    ja: 'アルガルヴェ（ヴィラモウラ＆ファロ）',
    ko: '알가르브 (빌라모라 & 파루)',
    sv: 'Algarve (Vilamoura & Faro)',
    da: 'Algarve (Vilamoura & Faro)',
    nb: 'Algarve (Vilamoura & Faro)',
  },
  majorque: {
    pt: 'Maiorca (Palma)',
    de: 'Mallorca (Palma)',
    nl: 'Mallorca (Palma)',
    zh: '马略卡岛（帕尔马）',
    ja: 'マヨルカ島（パルマ）',
    ko: '마요르카 (팔마)',
    sv: 'Mallorca (Palma)',
    da: 'Mallorca (Palma)',
    nb: 'Mallorca (Palma)',
  },
  'costa-blanca': {
    pt: 'Costa Blanca (Alicante e Múrcia)',
    de: 'Costa Blanca (Alicante & Murcia)',
    nl: 'Costa Blanca (Alicante & Murcia)',
    zh: '白色海岸（阿利坎特和穆尔西亚）',
    ja: 'コスタ・ブランカ（アリカンテ＆ムルシア）',
    ko: '코스타 블랑카 (알리칸테 & 무르시아)',
    sv: 'Costa Blanca (Alicante & Murcia)',
    da: 'Costa Blanca (Alicante & Murcia)',
    nb: 'Costa Blanca (Alicante & Murcia)',
  },
  'iles-canaries': {
    pt: 'Ilhas Canárias (Tenerife e Gran Canaria)',
    de: 'Kanarische Inseln (Teneriffa & Gran Canaria)',
    nl: 'Canarische Eilanden (Tenerife & Gran Canaria)',
    zh: '加那利群岛（特内里费和大加那利）',
    ja: 'カナリア諸島（テネリフェ＆グラン・カナリア）',
    ko: '카나리아 제도 (테네리페 & 그란카나리아)',
    sv: 'Kanarieöarna (Teneriffa & Gran Canaria)',
    da: 'De Kanariske Øer (Tenerife & Gran Canaria)',
    nb: 'Kanariøyene (Tenerife & Gran Canaria)',
  },
  geneve: {
    pt: 'Genebra, Lago Léman e Annecy',
    de: 'Genf, Genfersee & Annecy',
    nl: 'Genève, Meer van Genève & Annecy',
    zh: '日内瓦、莱芒湖和安纳西',
    ja: 'ジュネーブ・レマン湖＆アヌシー',
    ko: '제네바·레만호 & 안시',
    sv: 'Genève, Genèvesjön & Annecy',
    da: 'Genève, Genèvesøen & Annecy',
    nb: 'Genève, Genèvesjøen & Annecy',
  },
  paris: {
    pt: 'Paris e Île-de-France',
    de: 'Paris & Île-de-France',
    nl: 'Parijs & Île-de-France',
    zh: '巴黎和法兰西岛',
    ja: 'パリ＆イル・ド・フランス',
    ko: '파리 & 일드프랑스',
    sv: 'Paris & Île-de-France',
    da: 'Paris & Île-de-France',
    nb: 'Paris & Île-de-France',
  },
  londres: {
    pt: 'Londres e Surrey',
    de: 'London & Surrey',
    nl: 'Londen & Surrey',
    zh: '伦敦和萨里',
    ja: 'ロンドン＆サリー',
    ko: '런던 & 서리',
    sv: 'London & Surrey',
    da: 'London & Surrey',
    nb: 'London & Surrey',
  },
  ecosse: {
    pt: 'Escócia (Edimburgo e St Andrews)',
    de: 'Schottland (Edinburgh & St Andrews)',
    nl: 'Schotland (Edinburgh & St Andrews)',
    zh: '苏格兰（爱丁堡和圣安德鲁斯）',
    ja: 'スコットランド（エディンバラ＆セント・アンドリュース）',
    ko: '스코틀랜드 (에든버러 & 세인트앤드루스)',
    sv: 'Skottland (Edinburgh & St Andrews)',
    da: 'Skotland (Edinburgh & St Andrews)',
    nb: 'Skottland (Edinburgh & St Andrews)',
  },
  irlande: {
    pt: 'Irlanda',
    de: 'Irland',
    nl: 'Ierland',
    zh: '爱尔兰',
    ja: 'アイルランド',
    ko: '아일랜드',
    sv: 'Irland',
    da: 'Irland',
    nb: 'Irland',
  },
  lisbonne: {
    pt: 'Lisboa, Cascais e Óbidos',
    de: 'Lissabon, Cascais & Óbidos',
    nl: 'Lissabon, Cascais & Óbidos',
    zh: '里斯本、卡斯凯什和奥比都斯',
    ja: 'リスボン・カスカイス＆オビドス',
    ko: '리스본·카스카이스 & 오비두스',
    sv: 'Lissabon, Cascais & Óbidos',
    da: 'Lissabon, Cascais & Óbidos',
    nb: 'Lissabon, Cascais & Óbidos',
  },
  italie: {
    pt: 'Itália',
    de: 'Italien',
    nl: 'Italië',
    zh: '意大利',
    ja: 'イタリア',
    ko: '이탈리아',
    sv: 'Italien',
    da: 'Italien',
    nb: 'Italia',
  },
  rome: {
    pt: 'Roma e Lácio',
    de: 'Rom & Latium',
    nl: 'Rome & Lazio',
    zh: '罗马和拉齐奥',
    ja: 'ローマ＆ラツィオ',
    ko: '로마 & 라치오',
    sv: 'Rom & Lazio',
    da: 'Rom & Lazio',
    nb: 'Roma & Lazio',
  },
  gand: {
    pt: 'Gante, Flandres e Bruxelas',
    de: 'Gent, Flandern & Brüssel',
    nl: 'Gent, Vlaanderen & Brussel',
    zh: '根特、佛兰德斯和布鲁塞尔',
    ja: 'ヘント・フランダース＆ブリュッセル',
    ko: '헨트·플랑드르 & 브뤼셀',
    sv: 'Gent, Flandern & Bryssel',
    da: 'Gent, Flandern & Bruxelles',
    nb: 'Gent, Flandern & Brussel',
  },
  'pays-bas': {
    pt: 'Países Baixos',
    de: 'Niederlande',
    nl: 'Nederland',
    zh: '荷兰',
    ja: 'オランダ',
    ko: '네덜란드',
    sv: 'Nederländerna',
    da: 'Holland',
    nb: 'Nederland',
  },
  autriche: {
    pt: 'Áustria',
    de: 'Österreich',
    nl: 'Oostenrijk',
    zh: '奥地利',
    ja: 'オーストリア',
    ko: '오스트리아',
    sv: 'Österrike',
    da: 'Østrig',
    nb: 'Østerrike',
  },
  danemark: {
    pt: 'Dinamarca',
    de: 'Dänemark',
    nl: 'Denemarken',
    zh: '丹麦',
    ja: 'デンマーク',
    ko: '덴마크',
    sv: 'Danmark',
    da: 'Danmark',
    nb: 'Danmark',
  },
  suede: {
    pt: 'Suécia',
    de: 'Schweden',
    nl: 'Zweden',
    zh: '瑞典',
    ja: 'スウェーデン',
    ko: '스웨덴',
    sv: 'Sverige',
    da: 'Sverige',
    nb: 'Sverige',
  },
  norvege: {
    pt: 'Noruega',
    de: 'Norwegen',
    nl: 'Noorwegen',
    zh: '挪威',
    ja: 'ノルウェー',
    ko: '노르웨이',
    sv: 'Norge',
    da: 'Norge',
    nb: 'Norge',
  },
  finlande: {
    pt: 'Finlândia',
    de: 'Finnland',
    nl: 'Finland',
    zh: '芬兰',
    ja: 'フィンランド',
    ko: '핀란드',
    sv: 'Finland',
    da: 'Finland',
    nb: 'Finland',
  },
  belek: {
    pt: 'Belek (Antália, Turquia)',
    de: 'Belek (Antalya, Türkei)',
    nl: 'Belek (Antalya, Turkije)',
    zh: '贝莱克（土耳其安塔利亚）',
    ja: 'ベレク（トルコ・アンタルヤ）',
    ko: '벨렉 (튀르키예 안탈리아)',
    sv: 'Belek (Antalya, Turkiet)',
    da: 'Belek (Antalya, Tyrkiet)',
    nb: 'Belek (Antalya, Tyrkia)',
  },
  maroc: {
    pt: 'Marraquexe e Marrocos',
    de: 'Marrakesch & Marokko',
    nl: 'Marrakesh & Marokko',
    zh: '马拉喀什和摩洛哥',
    ja: 'マラケシュ＆モロッコ',
    ko: '마라케시 & 모로코',
    sv: 'Marrakech & Marocko',
    da: 'Marrakech & Marokko',
    nb: 'Marrakech & Marokko',
  },
  dubai: {
    pt: 'Dubai e Sharjah',
    de: 'Dubai & Schardscha',
    nl: 'Dubai & Sharjah',
    zh: '迪拜和沙迦',
    ja: 'ドバイ＆シャルジャ',
    ko: '두바이 & 샤르자',
    sv: 'Dubai & Sharjah',
    da: 'Dubai & Sharjah',
    nb: 'Dubai & Sharjah',
  },
  'abu-dhabi': {
    pt: 'Abu Dhabi',
    de: 'Abu Dhabi',
    nl: 'Abu Dhabi',
    zh: '阿布扎比',
    ja: 'アブダビ',
    ko: '아부다비',
    sv: 'Abu Dhabi',
    da: 'Abu Dhabi',
    nb: 'Abu Dhabi',
  },
  'ile-maurice': {
    pt: 'Ilhas Maurícias',
    de: 'Mauritius',
    nl: 'Mauritius',
    zh: '毛里求斯',
    ja: 'モーリシャス',
    ko: '모리셔스',
    sv: 'Mauritius',
    da: 'Mauritius',
    nb: 'Mauritius',
  },
  miami: {
    pt: 'Miami e Sul da Flórida',
    de: 'Miami & Südflorida',
    nl: 'Miami & Zuid-Florida',
    zh: '迈阿密和南佛罗里达',
    ja: 'マイアミ＆南フロリダ',
    ko: '마이애미 & 남부 플로리다',
    sv: 'Miami & södra Florida',
    da: 'Miami & Sydflorida',
    nb: 'Miami & Sør-Florida',
  },
  orlando: {
    pt: 'Orlando (Flórida)',
    de: 'Orlando (Florida)',
    nl: 'Orlando (Florida)',
    zh: '奥兰多（佛罗里达）',
    ja: 'オーランド（フロリダ）',
    ko: '올랜도 (플로리다)',
    sv: 'Orlando (Florida)',
    da: 'Orlando (Florida)',
    nb: 'Orlando (Florida)',
  },
  scottsdale: {
    pt: 'Scottsdale e Phoenix (Arizona)',
    de: 'Scottsdale & Phoenix (Arizona)',
    nl: 'Scottsdale & Phoenix (Arizona)',
    zh: '斯科茨代尔和菲尼克斯（亚利桑那）',
    ja: 'スコッツデール＆フェニックス（アリゾナ）',
    ko: '스코츠데일 & 피닉스 (애리조나)',
    sv: 'Scottsdale & Phoenix (Arizona)',
    da: 'Scottsdale & Phoenix (Arizona)',
    nb: 'Scottsdale & Phoenix (Arizona)',
  },
  'los-angeles': {
    pt: 'Los Angeles e Sul da Califórnia',
    de: 'Los Angeles & Südkalifornien',
    nl: 'Los Angeles & Zuid-Californië',
    zh: '洛杉矶和南加州',
    ja: 'ロサンゼルス＆南カリフォルニア',
    ko: '로스앤젤레스 & 남부 캘리포니아',
    sv: 'Los Angeles & södra Kalifornien',
    da: 'Los Angeles & Sydcalifornien',
    nb: 'Los Angeles & Sør-California',
  },
  'las-vegas': {
    pt: 'Las Vegas (Nevada)',
    de: 'Las Vegas (Nevada)',
    nl: 'Las Vegas (Nevada)',
    zh: '拉斯维加斯（内华达）',
    ja: 'ラスベガス（ネバダ）',
    ko: '라스베이거스 (네바다)',
    sv: 'Las Vegas (Nevada)',
    da: 'Las Vegas (Nevada)',
    nb: 'Las Vegas (Nevada)',
  },
  'myrtle-beach': {
    pt: 'Myrtle Beach (Carolina do Sul)',
    de: 'Myrtle Beach (South Carolina)',
    nl: 'Myrtle Beach (South Carolina)',
    zh: '默特尔比奇（南卡罗来纳）',
    ja: 'マートルビーチ（サウスカロライナ）',
    ko: '머틀 비치 (사우스캐롤라이나)',
    sv: 'Myrtle Beach (South Carolina)',
    da: 'Myrtle Beach (South Carolina)',
    nb: 'Myrtle Beach (South Carolina)',
  },
  'new-york': {
    pt: 'Nova Iorque e Tri-State',
    de: 'New York & Tri-State',
    nl: 'New York & Tri-State',
    zh: '纽约和三州地区',
    ja: 'ニューヨーク＆トライステート',
    ko: '뉴욕 & 트라이스테이트',
    sv: 'New York & Tri-State',
    da: 'New York & Tri-State',
    nb: 'New York & Tri-State',
  },
  toronto: {
    pt: 'Toronto e Ontário (Canadá)',
    de: 'Toronto & Ontario (Kanada)',
    nl: 'Toronto & Ontario (Canada)',
    zh: '多伦多和安大略（加拿大）',
    ja: 'トロント＆オンタリオ（カナダ）',
    ko: '토론토 & 온타리오 (캐나다)',
    sv: 'Toronto & Ontario (Kanada)',
    da: 'Toronto & Ontario (Canada)',
    nb: 'Toronto & Ontario (Canada)',
  },
  sydney: {
    pt: 'Sydney (Austrália)',
    de: 'Sydney (Australien)',
    nl: 'Sydney (Australië)',
    zh: '悉尼（澳大利亚）',
    ja: 'シドニー（オーストラリア）',
    ko: '시드니 (호주)',
    sv: 'Sydney (Australien)',
    da: 'Sydney (Australien)',
    nb: 'Sydney (Australia)',
  },
  tokyo: {
    pt: 'Tóquio e Kanto (Japão)',
    de: 'Tokio & Kanto (Japan)',
    nl: 'Tokio & Kanto (Japan)',
    zh: '东京和关东（日本）',
    ja: '東京・関東（日本）',
    ko: '도쿄 & 간토 (일본)',
    sv: 'Tokyo & Kanto (Japan)',
    da: 'Tokyo & Kanto (Japan)',
    nb: 'Tokyo & Kanto (Japan)',
  },
  bangkok: {
    pt: 'Banguecoque (Tailândia)',
    de: 'Bangkok (Thailand)',
    nl: 'Bangkok (Thailand)',
    zh: '曼谷（泰国）',
    ja: 'バンコク（タイ）',
    ko: '방콕 (태국)',
    sv: 'Bangkok (Thailand)',
    da: 'Bangkok (Thailand)',
    nb: 'Bangkok (Thailand)',
  },
  'afrique-du-sud': {
    pt: 'África do Sul',
    de: 'Südafrika',
    nl: 'Zuid-Afrika',
    zh: '南非',
    ja: '南アフリカ',
    ko: '남아프리카공화국',
    sv: 'Sydafrika',
    da: 'Sydafrika',
    nb: 'Sør-Afrika',
  },
  'le-cap': {
    pt: 'Cidade do Cabo (África do Sul)',
    de: 'Kapstadt (Südafrika)',
    nl: 'Kaapstad (Zuid-Afrika)',
    zh: '开普敦（南非）',
    ja: 'ケープタウン（南アフリカ）',
    ko: '케이프타운 (남아프리카공화국)',
    sv: 'Kapstaden (Sydafrika)',
    da: 'Cape Town (Sydafrika)',
    nb: 'Cape Town (Sør-Afrika)',
  },
};

export interface DestinationLike {
  slug: string;
  name: { fr: string; en: string; es: string };
  summary: { fr: string; en: string; es: string };
}

/** Retourne le nom et le résumé d'une destination dans l'une des 12 langues SEO (sans jamais inventer de chiffres). */
export function getDestinationCopy(dest: DestinationLike, locale: SeoLocale): { name: string; summary: string } {
  if (locale === 'fr' || locale === 'en' || locale === 'es') {
    return { name: dest.name[locale], summary: dest.summary[locale] };
  }
  const name = DESTINATION_NAMES[dest.slug]?.[locale] ?? dest.name.en;
  const summaryByLocale: Record<ExtraSeoLocale, (n: string) => string> = {
    pt: (n) => `Compare green fees e horários de saída em ${n} no GolFissa e reserve diretamente no clube sem comissões.`,
    de: (n) => `Vergleichen Sie Greenfees und Startzeiten in ${n} auf GolFissa und buchen Sie direkt beim Club ohne Provision.`,
    nl: (n) => `Vergelijk greenfees en starttijden in ${n} op GolFissa en boek rechtstreeks bij de club zonder commissie.`,
    zh: (n) => `在 GolFissa 比较${n}高尔夫球场果岭费与开球时间，直接向球会预订，零佣金。`,
    ja: (n) => `GolFissaで${n}のゴルフ場グリーンフィーとスタート時間を比較し、手数料0%で直接予約。`,
    ko: (n) => `GolFissa에서 ${n} 골프장 그린피와 티타임을 비교하고 수수료 0%로 클럽에 직접 예약하세요.`,
    sv: (n) => `Jämför greenfees och starttider i ${n} på GolFissa och boka direkt hos klubben utan provision.`,
    da: (n) => `Sammenlign greenfees og starttider i ${n} på GolFissa og book direkte hos klubben uden kommission.`,
    nb: (n) => `Sammenlign greenfees og starttider i ${n} på GolFissa og bestill direkte hos klubben uten provisjon.`,
  };
  return { name, summary: summaryByLocale[locale](name) };
}

export interface HomeSeoCopy {
  title: string;
  description: string;
}

export const HOME_SEO_COPY: Record<SeoLocale, HomeSeoCopy> = {
  fr: {
    title: 'GolFissa — Trouvez un golf, comparez les green fees et réservez',
    description:
      'Trouvez un golf près de chez vous ou de votre lieu de vacances, comparez les green fees en direct sans commission et invitez vos amis à jouer.',
  },
  en: {
    title: 'GolFissa — Find golf courses, compare green fees & book direct',
    description:
      'Find golf courses near you or your holiday destination, compare direct green fees with 0% commission, and invite friends to play.',
  },
  es: {
    title: 'GolFissa — Encuentra campos de golf, compara green fees y reserva',
    description:
      'Encuentra campos de golf cerca de ti o de tu destino de vacaciones, compara tarifas directas sin comisiones e invita a tus amigos a jugar.',
  },
  pt: {
    title: 'GolFissa — Encontre campos de golfe, compare green fees e reserve',
    description:
      'Encontre campos de golfe perto de si ou do seu destino de férias, compare green fees diretos sem comissões e convide amigos para jogar.',
  },
  de: {
    title: 'GolFissa — Golfplätze finden, Greenfees vergleichen & direkt buchen',
    description:
      'Finden Sie Golfplätze in Ihrer Nähe oder am Urlaubsort, vergleichen Sie Greenfees direkt ohne Provision und laden Sie Freunde zum Spielen ein.',
  },
  nl: {
    title: 'GolFissa — Vind golfbanen, vergelijk greenfees & boek direct',
    description:
      'Vind golfbanen bij u in de buurt of op uw vakantiebestemming, vergelijk greenfees zonder commissie en nodig vrienden uit om te spelen.',
  },
  zh: {
    title: 'GolFissa — 查找高尔夫球场、比较果岭费并直接预订',
    description: '查找附近或度假目的地的高尔夫球场，比较球会直订果岭费（零佣金），并邀请好友同场打球。',
  },
  ja: {
    title: 'GolFissa — ゴルフ場検索・グリーンフィー比較・直接予約',
    description: '周辺や旅行先のゴルフ場を探し、手数料0%でグリーンフィーを比較・直接予約。友人へのラウンド招待も簡単。',
  },
  ko: {
    title: 'GolFissa — 골프장 검색, 그린피 비교 및 직접 예약',
    description: '주변이나 여행지의 골프장을 찾고 수수료 0%로 그린피를 비교·직접 예약하며 친구들과 라운드를 계획하세요.',
  },
  sv: {
    title: 'GolFissa — Hitta golfbanor, jämför greenfees & boka direkt',
    description:
      'Hitta golfbanor nära dig eller på resmålet, jämför greenfees direkt utan provision och bjud in vänner att spela.',
  },
  da: {
    title: 'GolFissa — Find golfbaner, sammenlign greenfees & book direkte',
    description:
      'Find golfbaner nær dig eller på din rejsedestination, sammenlign greenfees direkte uden kommission og inviter venner med på runden.',
  },
  nb: {
    title: 'GolFissa — Finn golfbaner, sammenlign greenfees & bestill direkte',
    description:
      'Finn golfbaner nær deg eller på feriemålet, sammenlign greenfees direkte uten provisjon og inviter venner til å spille.',
  },
};

export function destinationsIndexCopy(locale: SeoLocale, count: number): { title: string; description: string } {
  switch (locale) {
    case 'fr':
      return {
        title: 'Destinations golf dans le monde | GolFissa',
        description: `Comparez les green fees et réservations en direct dans ${count} destinations golf incontournables sur GolFissa (0 % de commission).`,
      };
    case 'en':
      return {
        title: 'Worldwide Golf Destinations | GolFissa',
        description: `Compare green fees and direct online tee times across ${count} top golf destinations on GolFissa (0% commission).`,
      };
    case 'es':
      return {
        title: 'Destinos de golf en el mundo | GolFissa',
        description: `Compara green fees y reservas directas online en ${count} destinos de golf imprescindibles en GolFissa (0 % de comisión).`,
      };
    case 'pt':
      return {
        title: 'Destinos de golfe no mundo | GolFissa',
        description: `Compare green fees e reservas diretas online em ${count} destinos de golfe imperdíveis no GolFissa (0% de comissão).`,
      };
    case 'de':
      return {
        title: 'Golfdestinationen weltweit | GolFissa',
        description: `Vergleichen Sie Greenfees und direkte Online-Startzeiten in ${count} Top-Golfdestinationen auf GolFissa (0 % Provision).`,
      };
    case 'nl':
      return {
        title: 'Golfbestemmingen wereldwijd | GolFissa',
        description: `Vergelijk greenfees en directe online starttijden in ${count} top-golfbestemmingen op GolFissa (0% commissie).`,
      };
    case 'zh':
      return {
        title: '全球高尔夫目的地 | GolFissa',
        description: `在 GolFissa 比较全球 ${count} 个热门高尔夫目的地的果岭费与直订开球时间（零佣金）。`,
      };
    case 'ja':
      return {
        title: '世界のゴルフ旅行先・目的地一覧 | GolFissa',
        description: `GolFissaで世界${count}カ所の人気ゴルフ旅行先のグリーンフィーと直接予約を比較（手数料0%）。`,
      };
    case 'ko':
      return {
        title: '전 세계 골프 여행지 | GolFissa',
        description: `GolFissa에서 전 세계 ${count}개 인기 골프 여행지의 그린피와 직접 예약을 비교하세요 (수수료 0%).`,
      };
    case 'sv':
      return {
        title: 'Golfdestinationer i världen | GolFissa',
        description: `Jämför greenfees och direktbokning online på ${count} populära golfdestinationer på GolFissa (0 % provision).`,
      };
    case 'da':
      return {
        title: 'Golfdestinationer i hele verden | GolFissa',
        description: `Sammenlign greenfees og direkte online starttider på ${count} populære golfdestinationer på GolFissa (0 % kommission).`,
      };
    case 'nb':
      return {
        title: 'Golfdestinasjoner i verden | GolFissa',
        description: `Sammenlign greenfees og direkte online starttider på ${count} populære golfdestinasjoner på GolFissa (0 % provisjon).`,
      };
  }
}

export function destinationTitleCopy(locale: SeoLocale, destName: string): { title: string; collectionName: string } {
  switch (locale) {
    case 'fr':
      return { title: `Golf ${destName} — Green fees & départs | GolFissa`, collectionName: `Golf ${destName}` };
    case 'en':
      return { title: `Golf in ${destName} — Green fees & tee times | GolFissa`, collectionName: `Golf in ${destName}` };
    case 'es':
      return { title: `Golf en ${destName} — Green fees y salidas | GolFissa`, collectionName: `Golf en ${destName}` };
    case 'pt':
      return { title: `Golfe em ${destName} — Green fees e saídas | GolFissa`, collectionName: `Golfe em ${destName}` };
    case 'de':
      return { title: `Golf in ${destName} — Greenfees & Startzeiten | GolFissa`, collectionName: `Golf in ${destName}` };
    case 'nl':
      return { title: `Golfen in ${destName} — Greenfees & starttijden | GolFissa`, collectionName: `Golfen in ${destName}` };
    case 'zh':
      return { title: `${destName}高尔夫球场 — 果岭费与开球时间 | GolFissa`, collectionName: `${destName}高尔夫球场` };
    case 'ja':
      return { title: `${destName}のゴルフ場 — グリーンフィー・スタート時間 | GolFissa`, collectionName: `${destName}のゴルフ場` };
    case 'ko':
      return { title: `${destName} 골프장 — 그린피 및 티타임 | GolFissa`, collectionName: `${destName} 골프장` };
    case 'sv':
      return { title: `Golf i ${destName} — Greenfees & starttider | GolFissa`, collectionName: `Golf i ${destName}` };
    case 'da':
      return { title: `Golf i ${destName} — Greenfees & starttider | GolFissa`, collectionName: `Golf i ${destName}` };
    case 'nb':
      return { title: `Golf i ${destName} — Greenfees & starttider | GolFissa`, collectionName: `Golf i ${destName}` };
  }
}

export interface GolfMetaInput {
  name: string;
  holes?: number | null;
  minPrice?: { amount: number; currency: string } | null;
  rating?: { average: number; count: number } | null;
  address?: string | null;
}

/** Construit `<title>` et `<meta description>` d'une fiche golf dans l'une des 12 langues (tarifs toujours dans la devise du club). */
export function golfSeoCopy(locale: SeoLocale, g: GolfMetaInput): { title: string; description: string } {
  const amt = g.minPrice ? Math.round(g.minPrice.amount) : null;
  const cur = g.minPrice?.currency ?? '';
  switch (locale) {
    case 'fr': {
      const bits = [
        g.holes ? `${g.holes} trous` : null,
        amt != null ? `Green fee dès ${amt} ${cur}` : null,
        g.rating ? `Note ${g.rating.average}/5` : null,
        g.address || null,
      ].filter(Boolean);
      return {
        title: `${g.name} — Green fees & réservation directe | GolFissa`,
        description: bits.length
          ? `${g.name} : ${bits.join(' · ')}. Comparez et réservez directement sans commission sur GolFissa.`
          : `Consultez les tarifs, disponibilités et coordonnées de ${g.name} sur GolFissa.`,
      };
    }
    case 'en': {
      const bits = [
        g.holes ? `${g.holes} holes` : null,
        amt != null ? `Green fee from ${amt} ${cur}` : null,
        g.rating ? `Rated ${g.rating.average}/5` : null,
        g.address || null,
      ].filter(Boolean);
      return {
        title: `${g.name} — Green fees & direct booking | GolFissa`,
        description: bits.length
          ? `${g.name}: ${bits.join(' · ')}. Compare rates and book directly with 0% commission on GolFissa.`
          : `Check green fees, tee times and club details for ${g.name} on GolFissa.`,
      };
    }
    case 'es': {
      const bits = [
        g.holes ? `${g.holes} hoyos` : null,
        amt != null ? `Green fee desde ${amt} ${cur}` : null,
        g.rating ? `Nota ${g.rating.average}/5` : null,
        g.address || null,
      ].filter(Boolean);
      return {
        title: `${g.name} — Green fees y reserva directa | GolFissa`,
        description: bits.length
          ? `${g.name}: ${bits.join(' · ')}. Compara tarifas y reserva directamente sin comisiones en GolFissa.`
          : `Consulta tarifas, disponibilidad y datos de contacto de ${g.name} en GolFissa.`,
      };
    }
    case 'pt': {
      const bits = [
        g.holes ? `${g.holes} buracos` : null,
        amt != null ? `Green fee desde ${amt} ${cur}` : null,
        g.rating ? `Nota ${g.rating.average}/5` : null,
        g.address || null,
      ].filter(Boolean);
      return {
        title: `${g.name} — Green fees e reserva direta | GolFissa`,
        description: bits.length
          ? `${g.name}: ${bits.join(' · ')}. Compare tarifas e reserve diretamente sem comissões no GolFissa.`
          : `Consulte tarifas, disponibilidade e contactos de ${g.name} no GolFissa.`,
      };
    }
    case 'de': {
      const bits = [
        g.holes ? `${g.holes} Löcher` : null,
        amt != null ? `Greenfee ab ${amt} ${cur}` : null,
        g.rating ? `Bewertung ${g.rating.average}/5` : null,
        g.address || null,
      ].filter(Boolean);
      return {
        title: `${g.name} — Greenfees & Direktbuchung | GolFissa`,
        description: bits.length
          ? `${g.name}: ${bits.join(' · ')}. Preise vergleichen und direkt ohne Provision auf GolFissa buchen.`
          : `Greenfees, Startzeiten und Kontaktdaten für ${g.name} auf GolFissa ansehen.`,
      };
    }
    case 'nl': {
      const bits = [
        g.holes ? `${g.holes} holes` : null,
        amt != null ? `Greenfee vanaf ${amt} ${cur}` : null,
        g.rating ? `Score ${g.rating.average}/5` : null,
        g.address || null,
      ].filter(Boolean);
      return {
        title: `${g.name} — Greenfees & direct boeken | GolFissa`,
        description: bits.length
          ? `${g.name}: ${bits.join(' · ')}. Vergelijk tarieven en boek rechtstreeks zonder commissie op GolFissa.`
          : `Bekijk greenfees, starttijden en clubgegevens van ${g.name} op GolFissa.`,
      };
    }
    case 'zh': {
      const bits = [
        g.holes ? `${g.holes}洞` : null,
        amt != null ? `果岭费 ${amt} ${cur} 起` : null,
        g.rating ? `评分 ${g.rating.average}/5` : null,
        g.address || null,
      ].filter(Boolean);
      return {
        title: `${g.name} — 果岭费与直订 | GolFissa`,
        description: bits.length
          ? `${g.name}：${bits.join(' · ')}。在 GolFissa 比较价格并零佣金直订球会。`
          : `在 GolFissa 查看 ${g.name} 的果岭费、开球时间与球会信息。`,
      };
    }
    case 'ja': {
      const bits = [
        g.holes ? `${g.holes}ホール` : null,
        amt != null ? `グリーンフィー ${amt} ${cur}〜` : null,
        g.rating ? `評価 ${g.rating.average}/5` : null,
        g.address || null,
      ].filter(Boolean);
      return {
        title: `${g.name} — グリーンフィー・直接予約 | GolFissa`,
        description: bits.length
          ? `${g.name}：${bits.join(' · ')}。GolFissaで料金を比較し手数料0%で直接予約。`
          : `GolFissaで${g.name}のグリーンフィー・空き状況・コース情報を確認。`,
      };
    }
    case 'ko': {
      const bits = [
        g.holes ? `${g.holes}홀` : null,
        amt != null ? `그린피 ${amt} ${cur}부터` : null,
        g.rating ? `평점 ${g.rating.average}/5` : null,
        g.address || null,
      ].filter(Boolean);
      return {
        title: `${g.name} — 그린피 및 직접 예약 | GolFissa`,
        description: bits.length
          ? `${g.name}: ${bits.join(' · ')}. GolFissa에서 요금을 비교하고 수수료 0%로 직접 예약하세요.`
          : `GolFissa에서 ${g.name}의 그린피, 티타임 및 클럽 정보를 확인하세요.`,
      };
    }
    case 'sv': {
      const bits = [
        g.holes ? `${g.holes} hål` : null,
        amt != null ? `Greenfee från ${amt} ${cur}` : null,
        g.rating ? `Betyg ${g.rating.average}/5` : null,
        g.address || null,
      ].filter(Boolean);
      return {
        title: `${g.name} — Greenfees & direktbokning | GolFissa`,
        description: bits.length
          ? `${g.name}: ${bits.join(' · ')}. Jämför priser och boka direkt utan provision på GolFissa.`
          : `Se greenfees, starttider och klubbuppgifter för ${g.name} på GolFissa.`,
      };
    }
    case 'da': {
      const bits = [
        g.holes ? `${g.holes} huller` : null,
        amt != null ? `Greenfee fra ${amt} ${cur}` : null,
        g.rating ? `Bedømmelse ${g.rating.average}/5` : null,
        g.address || null,
      ].filter(Boolean);
      return {
        title: `${g.name} — Greenfees & direkte booking | GolFissa`,
        description: bits.length
          ? `${g.name}: ${bits.join(' · ')}. Sammenlign priser og book direkte uden kommission på GolFissa.`
          : `Se greenfees, starttider og kluboplysninger for ${g.name} på GolFissa.`,
      };
    }
    case 'nb': {
      const bits = [
        g.holes ? `${g.holes} hull` : null,
        amt != null ? `Greenfee fra ${amt} ${cur}` : null,
        g.rating ? `Vurdering ${g.rating.average}/5` : null,
        g.address || null,
      ].filter(Boolean);
      return {
        title: `${g.name} — Greenfees & direkte bestilling | GolFissa`,
        description: bits.length
          ? `${g.name}: ${bits.join(' · ')}. Sammenlign priser og bestill direkte uten provisjon på GolFissa.`
          : `Se greenfees, starttider og klubbinformasjon for ${g.name} på GolFissa.`,
      };
    }
  }
}

export function notFoundSeoCopy(locale: SeoLocale, kind: 'dest' | 'golf'): { title: string; description: string } {
  const destMap: Record<SeoLocale, { title: string; description: string }> = {
    fr: { title: 'Destination introuvable | GolFissa', description: 'Cette destination golf n’existe pas sur GolFissa.' },
    en: { title: 'Destination not found | GolFissa', description: 'This golf destination does not exist on GolFissa.' },
    es: { title: 'Destino no encontrado | GolFissa', description: 'Este destino de golf no existe en GolFissa.' },
    pt: { title: 'Destino não encontrado | GolFissa', description: 'Este destino de golfe não existe no GolFissa.' },
    de: { title: 'Destination nicht gefunden | GolFissa', description: 'Diese Golfdestination existiert nicht auf GolFissa.' },
    nl: { title: 'Bestemming niet gevonden | GolFissa', description: 'Deze golfbestemming bestaat niet op GolFissa.' },
    zh: { title: '未找到目的地 | GolFissa', description: 'GolFissa 上不存在此高尔夫目的地。' },
    ja: { title: '目的地が見つかりません | GolFissa', description: 'このゴルフ目的地はGolFissaに存在しません。' },
    ko: { title: '목적지를 찾을 수 없습니다 | GolFissa', description: '해당 골프 여행지가 GolFissa에 존재하지 않습니다.' },
    sv: { title: 'Destinationen hittades inte | GolFissa', description: 'Denna golfdestination finns inte på GolFissa.' },
    da: { title: 'Destination ikke fundet | GolFissa', description: 'Denne golfdestination findes ikke på GolFissa.' },
    nb: { title: 'Destinasjonen ble ikke funnet | GolFissa', description: 'Denne golfdestinasjonen finnes ikke på GolFissa.' },
  };
  const golfMap: Record<SeoLocale, { title: string; description: string }> = {
    fr: { title: 'Golf introuvable | GolFissa', description: 'Cette fiche golf n’existe pas ou a été retirée sur GolFissa.' },
    en: { title: 'Golf course not found | GolFissa', description: 'This golf course page does not exist on GolFissa.' },
    es: { title: 'Campo no encontrado | GolFissa', description: 'Esta ficha de campo de golf no existe en GolFissa.' },
    pt: { title: 'Campo não encontrado | GolFissa', description: 'Este campo de golfe não existe no GolFissa.' },
    de: { title: 'Golfplatz nicht gefunden | GolFissa', description: 'Diese Golfplatzseite existiert nicht auf GolFissa.' },
    nl: { title: 'Golfbaan niet gevonden | GolFissa', description: 'Deze golfbaanpagina bestaat niet op GolFissa.' },
    zh: { title: '未找到球场 | GolFissa', description: 'GolFissa 上不存在此高尔夫球场页面。' },
    ja: { title: 'ゴルフ場が見つかりません | GolFissa', description: 'このゴルフ場ページはGolFissaに存在しません。' },
    ko: { title: '골프장을 찾을 수 없습니다 | GolFissa', description: '해당 골프장 페이지가 GolFissa에 존재하지 않습니다.' },
    sv: { title: 'Golfbanan hittades inte | GolFissa', description: 'Denna golfbanesida finns inte på GolFissa.' },
    da: { title: 'Golfbane ikke fundet | GolFissa', description: 'Denne golfbaneside findes ikke på GolFissa.' },
    nb: { title: 'Golfbanen ble ikke funnet | GolFissa', description: 'Denne golfbanesiden finnes ikke på GolFissa.' },
  };
  return kind === 'dest' ? destMap[locale] : golfMap[locale];
}

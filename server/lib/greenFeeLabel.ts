/**
 * Libellés de tarifs qui ne sont jamais un green-fee visiteur, quelle que soit la langue du site :
 * location de matériel, cotisations, tarifs réduits (junior, étudiant, retraité), autres jeux (disc golf, minigolf),
 * repas inclus, 2e tour, parcours à nombre de trous inhabituel, pages piratées (casino…).
 * Utilisé par la lecture automatique des sites (en direct et en masse) : en cas de doute, aucun prix n'est affiché.
 */
const NOT_GREEN_FEE = new RegExp(
  [
    // anglais
    'trundler|trolley|\\bcart\\b|buggy|buggies|\\bhire\\b|rental|locker|lesson|coaching|membership|subscription|joining fee|voucher|gift card',
    'junior|student|scholar|prentice|tertiary|senior|pensioner|concession|child|kids|disc golf|foot ?golf|mini ?golf|crazy golf|\\brider\\b',
    '2nd 9|second (?:9|nine)|replay|\\b(?:back|front) ?(?:9|nine)\\b|sandwich|breakfast|lunch|dinner|bacon',
    // français, allemand, espagnol
    'location|chariot|voiturette|cotisation|abonnement|enfant|étudiant|etudiant',
    'mietwagen|e-?cart|mitgliedschaft|jugend|kinder|schüler|studenten',
    'alquiler|carro|abono|infantil|estudiante',
    // relevés au contrôle de l'étape 3 : âges, voiturettes, cartes de réduction, clients d'hôtel, réciprocité, jetons, école
    'menor(?:es)? de|young golfer|aged \\d|voiture|golf ?car\\b|riding fee|card ?holder|player.?s card|golfy|asgra|hotel guest|correspondencia|jetons?|[ée]cole de golf',
    // relevés au contrôle de la piste B : forfaits, groupes, ligues, compétitions, location, leçon (it.), voiturette (pl.), demi-tour en plus (ja.)
    'rounds of golf|\\brenta\\b|burger|beer|gruppi|group rate|groups? of|lezion|wózek|prize money|ladies day|riders\\b|spectator|college|trail fee|league|extra nine|ハーフ追加',
  ].join('|'),
  'i',
);
const ODD_HOLES = /\b(?:3|6|11|12|27|36)[- ]?(?:holes?|trous|löcher|hoyos)\b/i;
const SPAM = /casino|\bslots?\b|betting|poker|jackpot|viagra/i;

export function isDoubtfulGreenFeeLabel(label: string | null | undefined): boolean {
  if (!label) return false;
  return NOT_GREEN_FEE.test(label) || ODD_HOLES.test(label) || SPAM.test(label);
}

export function isSpamText(text: string | null | undefined): boolean {
  return !!text && SPAM.test(text);
}

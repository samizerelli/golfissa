import {
  Children,
  cloneElement,
  isValidElement,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type TableHTMLAttributes,
} from 'react';
import './sortTable.css';

/**
 * Tableau des rapports admin triable en cliquant sur un titre de colonne : 1er clic = du plus grand au plus petit
 * (ou A → Z pour du texte), 2e clic = sens inverse. On trie sur le texte affiché dans la cellule : nombres
 * (« 1 011 », « 657 (65 %) », « +3 »), dates (« 06/12/2026 », « 2026-12-06 », « 06/12 17:05 ») ou texte.
 * Les cases vides (« · », « — ») restent en bas. Une ligne marquée data-pin (ex. TOTAL) reste en tête, data-last en bas.
 * Les titres de groupe (sur plusieurs colonnes) et ceux qui contiennent déjà un bouton ne trient pas.
 */

type Key = { kind: 'empty' } | { kind: 'num'; n: number } | { kind: 'text'; t: string };

const SPACES = /[\s  ]+/g;

export function sortKey(raw: string): Key {
  const s = raw.replace(SPACES, ' ').trim();
  if (!s || /^[·—–-]$/.test(s)) return { kind: 'empty' };
  // 2026-12-06 (éventuellement suivi d'une heure)
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?/);
  if (m) return { kind: 'num', n: Number(`${m[1]}${m[2]}${m[3]}${(m[4] ?? '0').padStart(2, '0')}${m[5] ?? '00'}`) };
  // 06/12/2026, 06/12 ou 06/12 17:05
  m = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?:,? (\d{1,2}):(\d{2}))?/);
  if (m && (m[3] || m[4])) {
    const y = m[3] ? (m[3].length === 2 ? `20${m[3]}` : m[3]) : '0000';
    return { kind: 'num', n: Number(`${y}${m[2].padStart(2, '0')}${m[1].padStart(2, '0')}${(m[4] ?? '0').padStart(2, '0')}${m[5] ?? '00'}`) };
  }
  m = s.match(/^[+−-]?\d[\d ]*(?:[.,]\d+)?/);
  if (m) return { kind: 'num', n: Number(m[0].replace(/ /g, '').replace(',', '.').replace('−', '-')) };
  return { kind: 'text', t: s.replace(/^[^\p{L}\p{N}]+/u, '') };
}

type Sort = { col: number; dir: 1 | -1 };

export function SortTable({ children, onClick, onKeyDown, className, ...rest }: TableHTMLAttributes<HTMLTableElement>) {
  const ref = useRef<HTMLTableElement>(null);
  const thRef = useRef<HTMLTableCellElement | null>(null);
  const [sort, setSort] = useState<Sort | null>(null);
  const [order, setOrder] = useState<string[] | null>(null);

  // Lignes du corps repérées par leur clé React (data-sk) et leur rang d'origine (data-si, pour départager les égalités)
  const content = Children.map(children, (child) => {
    if (!isValidElement<{ children?: ReactNode }>(child) || child.type !== 'tbody') return child;
    const rows = Children.toArray(child.props.children).map((r, i) =>
      isValidElement(r) && r.type === 'tr' ? cloneElement(r as ReactElement<Record<string, unknown>>, { 'data-sk': String(r.key), 'data-si': i }) : r,
    );
    if (!order) return cloneElement(child, undefined, rows);
    const pos = new Map(order.map((k, i) => [k, i]));
    const rank = (r: ReactNode, i: number) => {
      if (!isValidElement(r)) return [0, i];
      const p = r.props as Record<string, unknown>;
      if (p['data-pin'] !== undefined) return [-1, i];
      if (p['data-last'] !== undefined) return [1, i];
      return [0, pos.get(String(r.key)) ?? order.length + i];
    };
    const sorted = rows
      .map((r, i) => ({ r, k: rank(r, i) }))
      .sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1])
      .map((x) => x.r);
    return cloneElement(child, undefined, sorted);
  });

  // Après chaque affichage : relire les cellules de la colonne choisie et recalculer l'ordre (les données peuvent changer)
  useLayoutEffect(() => {
    const table = ref.current;
    if (!table) return;
    for (const th of table.querySelectorAll<HTMLTableCellElement>('thead th')) {
      if (sortableTh(th)) {
        th.tabIndex = 0;
        th.setAttribute('aria-sort', th === thRef.current && sort ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none');
      }
    }
    if (!sort) {
      if (order) setOrder(null);
      return;
    }
    const rows = [...(table.tBodies[0]?.rows ?? [])].filter((r) => r.dataset.sk && !r.hasAttribute('data-pin') && !r.hasAttribute('data-last'));
    const items = rows.map((r) => ({ k: r.dataset.sk!, i: Number(r.dataset.si), v: sortKey(r.cells[sort.col]?.innerText ?? '') }));
    const numeric = items.every((x) => x.v.kind !== 'text');
    items.sort((a, b) => {
      if (a.v.kind === 'empty' || b.v.kind === 'empty') return (a.v.kind === 'empty' ? 1 : 0) - (b.v.kind === 'empty' ? 1 : 0) || a.i - b.i;
      const c = numeric
        ? (a.v as { n: number }).n - (b.v as { n: number }).n
        : textOf(a.v).localeCompare(textOf(b.v), 'fr', { numeric: true, sensitivity: 'base' });
      return c * sort.dir || a.i - b.i;
    });
    const next = items.map((x) => x.k);
    if (!order || next.length !== order.length || next.some((k, i) => k !== order[i])) setOrder(next);
  });

  const activate = (target: EventTarget) => {
    const th = (target as Element).closest?.('th');
    const table = ref.current;
    if (!th || !table || !th.closest('thead') || !sortableTh(th as HTMLTableCellElement)) return false;
    const col = columnOf(table, th as HTMLTableCellElement);
    if (col < 0) return false;
    // Sens du 1er clic : grand → petit pour des nombres ou des dates, A → Z pour du texte
    const sample = [...(table.tBodies[0]?.rows ?? [])].filter((r) => !r.hasAttribute('data-pin')).map((r) => sortKey(r.cells[col]?.innerText ?? ''));
    const firstDir: 1 | -1 = sample.some((k) => k.kind === 'text') ? 1 : -1;
    const same = thRef.current === th && sort?.col === col;
    thRef.current = th as HTMLTableCellElement;
    setSort({ col, dir: same ? ((-sort!.dir) as 1 | -1) : firstDir });
    return true;
  };

  return (
    <table
      {...rest}
      ref={ref}
      className={['gf-sort', className].filter(Boolean).join(' ')}
      onClick={(e: MouseEvent<HTMLTableElement>) => {
        onClick?.(e);
        if (!(e.target as Element).closest?.('a, button, input, select')) activate(e.target);
      }}
      onKeyDown={(e: KeyboardEvent<HTMLTableElement>) => {
        onKeyDown?.(e);
        if ((e.key === 'Enter' || e.key === ' ') && (e.target as Element).tagName === 'TH' && activate(e.target)) e.preventDefault();
      }}
    >
      {content}
    </table>
  );
}

const textOf = (k: Key) => (k.kind === 'text' ? k.t : k.kind === 'num' ? String(k.n) : '');

function sortableTh(th: HTMLTableCellElement) {
  return th.colSpan <= 1 && !th.querySelector('button, a, input') && th.innerText.trim() !== '';
}

/** Colonne d'un titre : celle de la cellule du corps placée sous son milieu (marche aussi avec des titres sur 2 lignes) */
function columnOf(table: HTMLTableElement, th: HTMLTableCellElement) {
  const row = [...(table.tBodies[0]?.rows ?? [])].find((r) => !r.hasAttribute('data-pin') && r.cells.length > 1) ?? table.tBodies[0]?.rows[0];
  if (!row) return -1;
  const b = th.getBoundingClientRect();
  const x = b.left + b.width / 2;
  return [...row.cells].findIndex((c) => {
    const r = c.getBoundingClientRect();
    return x >= r.left && x <= r.right;
  });
}

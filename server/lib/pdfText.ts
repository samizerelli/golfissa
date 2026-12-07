import zlib from 'node:zlib';

/** Décode les séquences d'échappement d'une chaîne littérale PDF `(...)`. */
function unescapePdfLiteral(s: string): string {
  return s
    .replace(/\\(\r\n|\n|\r)/g, '')
    .replace(/\\([0-7]{1,3})/g, (_, oct: string) => String.fromCharCode(parseInt(oct, 8)))
    .replace(/\\n/g, ' ')
    .replace(/\\r/g, ' ')
    .replace(/\\t/g, ' ')
    .replace(/\\b/g, '')
    .replace(/\\f/g, ' ')
    .replace(/\\([()\\])/g, '$1');
}

/** Décode une chaîne hexadécimale PDF `<...>` (UTF-16BE avec BOM FEFF ou Latin-1). */
function decodePdfHex(hex: string): string {
  const clean = hex.replace(/\s+/g, '');
  if (!clean) return '';
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  const bytes = Buffer.from(padded, 'hex');
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return out;
  }
  return bytes.toString('latin1');
}

/** Extrait les fragments lisibles (`Tj` / `TJ` / `'` / `"`) d'un flux de contenu PDF décompressé. */
function extractOperatorsText(content: string): string[] {
  const chunks: string[] = [];
  // Blocs texte BT ... ET (si présents), sinon tout le flux
  const blocks = [...content.matchAll(/\bBT\b([\s\S]*?)\bET\b/g)].map((m) => m[1]);
  const sources = blocks.length ? blocks : [content];

  for (const block of sources) {
    const lineParts: string[] = [];
    // Tableaux TJ : [(Green Fee) -20 ( 95 EUR)] TJ
    for (const m of block.matchAll(/\[((?:[^[\]]|\([^)]*\))*)\]\s*TJ/g)) {
      let piece = '';
      for (const item of m[1].matchAll(/\((?:\\.|[^\\)])*\)|<([0-9a-fA-F\s]+)>/g)) {
        if (item[0].startsWith('(')) piece += unescapePdfLiteral(item[0].slice(1, -1));
        else if (item[1]) piece += decodePdfHex(item[1]);
      }
      if (piece.trim()) lineParts.push(piece.trim());
    }
    // Chaînes simples Tj / ' / "
    const withoutTJ = block.replace(/\[((?:[^[\]]|\([^)]*\))*)\]\s*TJ/g, ' ');
    for (const m of withoutTJ.matchAll(/(?:\(((?:\\.|[^\\)])*)\)|<([0-9a-fA-F\s]+)>)\s*(?:Tj|'|"|\b)/g)) {
      const txt = m[1] != null ? unescapePdfLiteral(m[1]) : m[2] != null ? decodePdfHex(m[2]) : '';
      if (txt.trim()) lineParts.push(txt.trim());
    }
    if (lineParts.length) chunks.push(lineParts.join(' '));
  }
  return chunks;
}

/**
 * Extracteur texte PDF léger en Node pur (sans dépendance native, compatible Netlify Functions).
 * Décompresse les flux FlateDecode (`stream ... endstream`) et reconstitue les lignes de tarifs
 * séparées par ` | ` afin d'alimenter directement le parseur de green fees de `siteExtract.ts`.
 */
export function extractPdfText(buf: Buffer): string {
  if (buf.length < 16 || !buf.subarray(0, 8).toString('latin1').includes('%PDF')) return '';
  const raw = buf.toString('latin1');
  const lines: string[] = [];

  let pos = 0;
  let streams = 0;
  while (pos < raw.length && streams < 200) {
    const sIdx = raw.indexOf('stream', pos);
    if (sIdx < 0) break;
    const eIdx = raw.indexOf('endstream', sIdx + 6);
    if (eIdx < 0) break;
    streams++;

    let start = sIdx + 6;
    if (raw[start] === '\r' && raw[start + 1] === '\n') start += 2;
    else if (raw[start] === '\n' || raw[start] === '\r') start += 1;

    let end = eIdx;
    while (end > start && (raw[end - 1] === '\n' || raw[end - 1] === '\r')) end--;

    const dictWindow = raw.slice(Math.max(0, sIdx - 400), sIdx);
    const isFlate = /\/FlateDecode\b/.test(dictWindow);
    const isImage = /\/Subtype\s*\/Image\b/.test(dictWindow);

    if (!isImage && end > start && end - start < 2_000_000) {
      const slice = buf.subarray(start, end);
      let decoded = '';
      if (isFlate) {
        try {
          decoded = zlib.inflateSync(slice).toString('latin1');
        } catch {
          try {
            decoded = zlib.inflateRawSync(slice).toString('latin1');
          } catch {
            decoded = '';
          }
        }
      } else {
        decoded = slice.toString('latin1');
      }
      if (decoded && (decoded.includes('Tj') || decoded.includes('TJ'))) {
        lines.push(...extractOperatorsText(decoded));
      }
    }
    pos = eIdx + 9;
  }

  return lines
    .map((l) => l.replace(/[^\x20-\x7E\xA0-\xFF€£¥₩฿]+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((l) => l.length >= 2)
    .join(' | ');
}

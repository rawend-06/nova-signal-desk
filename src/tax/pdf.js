// Kleinst mogelijke PDF-schrijver (geen dependency): liggende A4-pagina's met regels in Courier.

const WIDTH = 842; // A4 liggend, in punten
const HEIGHT = 595;
const MARGIN = 36;
const LEADING = 12;
const PER_PAGE = Math.floor((HEIGHT - 2 * MARGIN) / LEADING);
// Tekens buiten Latin-1 die in WinAnsiEncoding een eigen code hebben.
const WIN_ANSI = { '€': 0x80, '’': 0x92, '‘': 0x91, '“': 0x93, '”': 0x94, '–': 0x96, '—': 0x97, '…': 0x85, '−': 0x2d };

function escape(text) {
  let out = '';
  for (const ch of String(text)) {
    const code = WIN_ANSI[ch] ?? ch.codePointAt(0);
    const byte = code >= 32 && code <= 255 ? code : 63; // '?'
    const c = String.fromCharCode(byte);
    out += c === '\\' || c === '(' || c === ')' ? `\\${c}` : c;
  }
  return out;
}

/**
 * @param {{text:string, bold?:boolean, size?:number}[]} lines
 * @returns {Buffer}
 */
export function createPdf(lines) {
  const pages = [];
  for (let i = 0; i < Math.max(1, lines.length); i += PER_PAGE) pages.push(lines.slice(i, i + PER_PAGE));

  // Objecten: 1 catalogus, 2 paginaboom, 3 en 4 lettertypes, daarna per pagina (pagina, inhoud).
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>',
  ];
  pages.forEach((page, i) => {
    const body = page
      .map((l, n) => `BT /${l.bold ? 'F2' : 'F1'} ${l.size ?? 8.5} Tf ${MARGIN} ${HEIGHT - MARGIN - n * LEADING} Td (${escape(l.text)}) Tj ET`)
      .concat(`BT /F1 7 Tf ${WIDTH - MARGIN - 60} 18 Td (pagina ${i + 1}/${pages.length}) Tj ET`)
      .join('\n');
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${WIDTH} ${HEIGHT}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`);
    objects.push(`<< /Length ${Buffer.byteLength(body, 'latin1')} >>\nstream\n${body}\nendstream`);
  });

  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = Buffer.byteLength(pdf, 'latin1');
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

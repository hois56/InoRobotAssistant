// A single A4 page. All drawing uses points from the top left. Text stays
// searchable: the font pack supplies glyph IDs, advances and the TrueType data.
const W = 595.28, H = 841.89;
const number = value => {
  if (!Number.isFinite(value)) throw new Error('Invalid PDF coordinate');
  return String(+value.toFixed(3));
};
const hex = value => value.toString(16).padStart(4, '0');
const rgb = color => color.match(/../g).map(byte => number(parseInt(byte, 16) / 255)).join(' ');

function unicodeMap(glyphs) {
  const lines = [
    '/CIDInit /ProcSet findresource begin', '12 dict begin', 'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /Adobe-Identity-UCS def', '/CMapType 2 def',
    '1 begincodespacerange', '<0000> <ffff>', 'endcodespacerange'
  ];
  const pairs = [...glyphs].map(([code, id]) => '<' + hex(id) + '> <' + hex(code.charCodeAt(0)) + '>');
  for (let i = 0; i < pairs.length; i += 100) {
    const group = pairs.slice(i, i + 100);
    lines.push(group.length + ' beginbfchar', ...group, 'endbfchar');
  }
  lines.push('endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end');
  return lines.join('\n');
}

// PDF dictionaries and drawing commands are ASCII. Only the font stream is
// binary; use byte offsets for xref rather than counting JavaScript characters.
function serialize(font, glyphs, commands) {
  const parts = [], offsets = [0];
  const encode = new TextEncoder();
  let position = 0;
  function append(data) {
    const bytes = typeof data === 'string' ? encode.encode(data) : data;
    parts.push(bytes);
    position += bytes.length;
  }
  function object(body, stream) {
    offsets.push(position);
    append((offsets.length - 1) + ' 0 obj\n<< ' + body);
    if (stream) {
      append(' /Length ' + stream.length + ' >>\nstream\n');
      append(stream);
      append('\nendstream');
    } else append(' >>');
    append('\nendobj\n');
  }
  append('%PDF-1.7\n');
  append(Uint8Array.of(37, 226, 227, 207, 211, 10));
  const name = '/INOTOA+' + font.name;
  object('/Type /Catalog /Pages 2 0 R');
  object('/Type /Pages /Kids [3 0 R] /Count 1');
  object('/Type /Page /Parent 2 0 R /MediaBox [0 0 ' + W + ' ' + H +
    '] /Resources << /Font << /F1 4 0 R >> >> /Contents 9 0 R');
  object('/Type /Font /Subtype /Type0 /BaseFont ' + name +
    ' /Encoding /Identity-H /DescendantFonts [5 0 R] /ToUnicode 6 0 R');
  object('/Type /Font /Subtype /CIDFontType2 /BaseFont ' + name +
    ' /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >>' +
    ' /FontDescriptor 7 0 R /CIDToGIDMap /Identity /W [0 [' + font.widths.join(' ') + ']]');
  object('', encode.encode(unicodeMap(glyphs)));
  object('/Type /FontDescriptor /FontName ' + name + ' /Flags 4 /FontBBox [' + font.bounds.join(' ') +
    '] /Ascent ' + font.ascent + ' /Descent ' + font.descent +
    ' /ItalicAngle 0 /CapHeight 720 /StemV 90 /FontFile2 8 0 R');
  object('/Filter /FlateDecode /Length1 ' + font.length,
    Uint8Array.from(atob(font.deflated), value => value.charCodeAt(0)));
  object('', encode.encode(commands.join('\n')));
  const xref = position;
  append('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n');
  for (const offset of offsets.slice(1)) append(String(offset).padStart(10, '0') + ' 00000 n \n');
  append('trailer\n<< /Root 1 0 R /Size ' + offsets.length + ' >>\nstartxref\n' + xref + '\n%%EOF\n');
  return new Blob(parts, { type: 'application/pdf' });
}

export async function createReportPage(locale) {
  const region = locale === 'ko' ? 'kr' : locale === 'zh-CN' ? 'sc' : 'latin';
  const response = await fetch(new URL('./report-fonts/' + region + '.json?v=20261216-3', import.meta.url));
  if (!response.ok) throw new Error('Report font unavailable');
  const font = await response.json();
  const glyphs = new Map(), commands = [];
  [...font.codes].forEach((code, id) => { if (code !== '\0') glyphs.set(code, id); });
  function encodeText(value) {
    const chars = String(value).normalize('NFC').replace(/[\u00a0\u202f]/g, ' ')
      .replace(/[→≈≤≥]/gu, char => glyphs.has(char) ? char : ({ '→': '-', '≈': '~', '≤': '<=', '≥': '>=' })[char]);
    return Array.from(chars, char => {
      if (!glyphs.has(char)) throw new Error('Unsupported report character U+' + hex(char.codePointAt(0)));
      return glyphs.get(char);
    });
  }
  function width(ids, size) {
    return ids.reduce((sum, id) => sum + font.widths[id], 0) * size / 1000;
  }
  function text(value, x, y, size, color, maxWidth, align = 'left', bold = false) {
    const ids = encodeText(value);
    const measured = width(ids, size);
    if (!measured) return;
    const scale = Math.min(1, maxWidth / measured);
    // Shrink within the allocated column, never crop a measurement or verdict.
    const w = measured * scale;
    const left = x - (align === 'right' ? w : align === 'center' ? w / 2 : 0);
    const ink = rgb(color);
    commands.push('q ' + ink + ' rg ' + ink + ' RG BT /F1 ' + number(size * scale) + ' Tf ' +
      (bold ? '2 Tr ' + number(size * scale * 0.021) + ' w ' : '') +
      '1 0 0 1 ' + number(left) + ' ' + number(H - y) + ' Tm <' + ids.map(hex).join('') + '> Tj ET Q');
  }
  function paragraph(value, x, y, size, color, maxWidth, leading) {
    const words = String(value).match(locale === 'zh-CN' ? /[A-Za-z0-9.]+|./gu : /\S+\s*/gu) || [];
    let line = '';
    for (const word of words) {
      if (line && width(encodeText(line + word), size) > maxWidth) {
        text(line.trim(), x, y, size, color, maxWidth);
        line = '';
        y += leading;
      }
      line += word;
    }
    text(line.trim(), x, y, size, color, maxWidth);
    return y + leading;
  }
  function rect(x, y, w, h, color) {
    commands.push(rgb(color) + ' rg ' + [x, H - y - h, w, h].map(number).join(' ') + ' re f');
  }
  function path(points, color, stroke = 0, dash = []) {
    const coords = points.map(([x, y], i) => number(x) + ' ' + number(H - y) + (i ? ' l' : ' m'));
    commands.push('q ' + rgb(color) + (stroke ? ' RG ' + number(stroke) + ' w 1 j [' + dash.map(number).join(' ') + '] 0 d ' : ' rg ') +
      coords.join(' ') + (stroke ? ' S' : ' f') + ' Q');
  }
  const textWidth = (value, size) => width(encodeText(value), size);
  return { text, textWidth, paragraph, rect, path, finish: () => serialize(font, glyphs, commands) };
}

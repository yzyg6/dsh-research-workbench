export function tablePreview(text, filename, { complete = true, limit = 101 } = {}) {
  const separator = /\.tsv$/i.test(filename) ? '\t' : ',';
  const rows = [];
  let row = [], cell = '', quoted = false, end = 0;
  for (let index = text.charCodeAt(0) === 0xfeff ? 1 : 0; index < text.length; index++) {
    const char = text[index];
    if (quoted && char === '"' && text[index + 1] === '"') { cell += '"'; index++; }
    else if (char === '"' && (quoted || !cell.length)) quoted = !quoted;
    else if (!quoted && char === separator) { row.push(cell); cell = ''; }
    else if (!quoted && (char === '\n' || char === '\r')) {
      if (char === '\r' && text[index + 1] === '\n') index++;
      row.push(cell); rows.push(row); row = []; cell = ''; end = index + 1;
      if (rows.length === limit) break;
    } else cell += char;
  }
  if (complete && !quoted && end < text.length && rows.length < limit) {
    row.push(cell); rows.push(row); end = text.length;
  }
  return { rows, end };
}

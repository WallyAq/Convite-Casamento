import { readSheet } from 'read-excel-file/node';
import { demand, HttpError } from './security.mjs';
import { normalize, guestInput, giftInput } from './validation.mjs';

export function parseCSV(source) {
  const input = source.replace(/^\uFEFF/, '');
  const firstLine = input.split(/\r?\n/, 1)[0];
  const delimiter = (firstLine.match(/;/g)?.length || 0) > (firstLine.match(/,/g)?.length || 0) ? ';' : ',';
  const rows = []; let row = [], cell = '', quoted = false, closed = false;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '"' && input[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') { quoted = false; closed = true; }
      else cell += c;
    } else if (c === delimiter || c === '\n' || c === '\r') {
      row.push(cell); cell = ''; closed = false;
      if (c !== delimiter) { rows.push(row); row = []; if (c === '\r' && input[i + 1] === '\n') i++; }
    } else if (c === '"') {
      demand(cell === '' && !closed, 'CSV: aspas em posição inválida.'); quoted = true;
    } else { demand(!closed || /\s/.test(c), 'CSV: conteúdo após fechamento de aspas.'); if (!closed) cell += c; }
  }
  demand(!quoted, 'CSV: campo com aspas não fechado.');
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

function validateZip(buffer) {
  let end = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  demand(end >= 0, 'Excel inválido. Envie um arquivo .xlsx.');
  const count = buffer.readUInt16LE(end + 10);
  let cursor = buffer.readUInt32LE(end + 16), expanded = 0;
  demand(count > 0 && count <= 500, 'Excel excede o limite de arquivos internos.');
  for (let i = 0; i < count; i++) {
    demand(cursor + 46 <= buffer.length && buffer.readUInt32LE(cursor) === 0x02014b50, 'Excel inválido.');
    expanded += buffer.readUInt32LE(cursor + 24);
    demand(expanded <= 20 * 1024 * 1024, 'Excel excede o limite descompactado de 20 MB.');
    cursor += 46 + buffer.readUInt16LE(cursor + 28) + buffer.readUInt16LE(cursor + 30) + buffer.readUInt16LE(cursor + 32);
  }
}
const aliases = {
  nome: 'name', name: 'name', telefone: 'phone', phone: 'phone', acompanhantes: 'max_companions',
  limite_acompanhantes: 'max_companions', max_companions: 'max_companions', descricao: 'description', description: 'description',
  imagem: 'image_url', image_url: 'image_url', valor: 'price', price: 'price', link: 'external_url', external_url: 'external_url',
  ativo: 'active', active: 'active',
};
export async function parseImport(buffer, format, kind) {
  let rows;
  if (format === 'xlsx') {
    validateZip(buffer);
    try { rows = await readSheet(buffer); } catch { throw new HttpError(400, 'Não foi possível ler o Excel. Envie .xlsx com dados na primeira aba.'); }
  } else {
    try { rows = parseCSV(new TextDecoder('utf-8', { fatal: true }).decode(buffer)); }
    catch (error) { if (error instanceof HttpError) throw error; throw new HttpError(400, 'Salve o CSV com codificação UTF-8.'); }
  }
  demand(rows.length > 1 && rows.length <= 1001, 'Importe de 1 a 1000 linhas por arquivo.');
  const headers = rows[0].map(cell => aliases[normalize(cell ?? '').replace(/ /g, '_')]);
  demand(headers.includes('name'), 'A primeira linha deve conter a coluna nome.');
  const allowed = kind === 'guests' ? ['name','phone','max_companions'] : ['name','description','image_url','price','external_url','active'];
  demand(headers.every(h => allowed.includes(h)) && new Set(headers).size === headers.length, `Colunas aceitas: ${allowed.join(', ')} (ou equivalentes em português).`);
  return rows.slice(1).map((row, index) => {
    if (row.every(cell => cell == null || String(cell).trim() === '')) return null;
    try {
      demand(row.length <= headers.length || row.slice(headers.length).every(v => v == null || v === ''), 'Há colunas sem cabeçalho.');
      const data = Object.fromEntries(headers.map((h, i) => [h, row[i] ?? '']));
      if (kind === 'gifts' && headers.includes('active')) {
        const raw = normalize(data.active);
        demand(['','true','false','sim','nao','1','0'].includes(raw), 'Ativo: use sim ou não.');
        data.active = ['', 'true','sim','1'].includes(raw);
      }
      return { line: index + 2, data: kind === 'guests' ? guestInput(data) : giftInput(data) };
    } catch (error) { throw new HttpError(400, `Linha ${index + 2}: ${error.message}`); }
  }).filter(Boolean);
}

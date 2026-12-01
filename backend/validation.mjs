import { demand } from './security.mjs';
export const normalize = value => String(value).normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().toLowerCase().replace(/\s+/g, ' ');
export function text(value, label, max = 150, required = true) {
  demand(value == null || typeof value === 'string' || typeof value === 'number', `${label}: formato inválido.`);
  const clean = String(value ?? '').trim();
  demand(clean.length <= max && (!required || clean.length >= 2), `${label}: informe de 2 a ${max} caracteres.`);
  return clean;
}
export function url(value, label) {
  const clean = text(value, label, 2000, false);
  if (!clean) return '';
  let parsed;
  try { parsed = new URL(clean); } catch { demand(false, `${label}: URL inválida.`); }
  demand(['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password, `${label}: use uma URL http ou https.`);
  return clean;
}
export function guestInput(body) {
  const name = text(body.name, 'Nome');
  const rawPhone = text(body.phone, 'Telefone', 30, false);
  demand(!rawPhone || /^[+\d\s().-]+$/.test(rawPhone), 'Telefone inválido.');
  const digits = rawPhone.replace(/\D/g, '');
  demand(!digits || (digits.length >= 10 && digits.length <= 15), 'Telefone deve incluir DDD (10 a 15 dígitos).');
  // Números locais brasileiros e sua versão com +55 devem ter a mesma identidade.
  const canonical = !rawPhone.startsWith('+') && [10,11].includes(digits.length) ? `55${digits}` : digits;
  const phone = canonical ? `+${canonical}` : '';
  const max = Number(body.max_companions ?? 0);
  demand(Number.isInteger(max) && max >= 0 && max <= 20, 'Acompanhantes: informe um inteiro de 0 a 20.');
  return { name, phone, identity_key: normalize(name), max_companions: max };
}
export function giftInput(body) {
  let cents = null;
  if (body.price !== undefined && body.price !== null && body.price !== '') {
    const raw = String(body.price).trim();
    demand(/^\d{1,8}([.,]\d{1,2})?$/.test(raw), 'Valor inválido. Use 199,90, sem separador de milhar.');
    cents = Math.round(Number(raw.replace(',', '.')) * 100);
  }
  demand(body.active === undefined || [true,false,0,1].includes(body.active), 'Ativo deve ser verdadeiro ou falso.');
  return { name: text(body.name, 'Nome'), description: text(body.description, 'Descrição', 2000, false),
    image_url: url(body.image_url, 'Imagem'), external_url: url(body.external_url, 'Link externo'),
    price_cents: cents, active: body.active === undefined ? 1 : Number(Boolean(body.active)) };
}

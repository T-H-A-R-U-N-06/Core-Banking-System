import { randomBytes, scrypt as scryptCallback, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
const scrypt = promisify(scryptCallback);
export const digest = value => createHash('sha256').update(value).digest('hex');
export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = await scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${salt}$${hash.toString('hex')}`;
}
export async function verifyPassword(password, stored) {
  const [scheme, salt, encoded] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !encoded) return false;
  const expected = Buffer.from(encoded, 'hex');
  const actual = await scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
export function fail(status, message) { const e = new Error(message); e.status = status; throw e; }
export function text(value, label, min = 1, max = 200) {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max) fail(400, `${label} must contain ${min}–${max} characters.`);
  return value.trim();
}
export function passwordValue(value) {
  if (typeof value !== 'string' || value.length < 12 || value.length > 128) fail(400, 'Password must contain 12–128 characters.');
  return value;
}
export function money(value) {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,9})(\.\d{1,2})?$/.test(value)) fail(400, 'Enter an amount as text, with at most two decimal places.');
  const [whole, fraction = ''] = value.split('.');
  if (BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')) <= 0n) fail(400, 'Amount must be greater than zero.');
  return `${whole}.${fraction.padEnd(2, '0')}`;
}
export function id(value) { if (!/^[1-9]\d{0,17}$/.test(String(value))) fail(400, 'Invalid record ID.'); return String(value); }

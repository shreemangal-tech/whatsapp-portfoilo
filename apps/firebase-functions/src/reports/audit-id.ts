import { z } from 'zod';

const alphabet =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const autoId = /^[0-9A-Za-z]{20}$/;
const capacity = 62n ** 20n;
const uuid = (hex: string) =>
  `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;

/** Reserved UUIDv8 payload preserves all 120 bits of a legacy Firestore auto ID. */
export function publicAuditId(id: string): string {
  if (z.uuid().safeParse(id).success) {
    if (id[14] === '8') throw new Error('AUDIT_ID_NAMESPACE_RESERVED');
    return id.toLowerCase();
  }
  if (!autoId.test(id)) throw new Error('AUDIT_ID_INVALID');
  let value = 0n;
  for (const char of id) value = value * 62n + BigInt(alphabet.indexOf(char));
  const bits = value.toString(2).padStart(122, '0');
  const encoded =
    bits.slice(0, 48) + '1000' + bits.slice(48, 60) + '10' + bits.slice(60);
  return uuid(
    BigInt('0b' + encoded)
      .toString(16)
      .padStart(32, '0'),
  );
}

/** Only returns a safe document ID; ownership is checked within the selected clinic. */
export function sourceAuditId(id: string): string | null {
  if (!z.uuid().safeParse(id).success) return null;
  if (id[14] !== '8') return id.toLowerCase();
  const bits = BigInt('0x' + id.replaceAll('-', ''))
    .toString(2)
    .padStart(128, '0');
  let value = BigInt(
    '0b' + bits.slice(0, 48) + bits.slice(52, 64) + bits.slice(66),
  );
  if (value >= capacity) return null;
  let result = '';
  for (let i = 0; i < 20; i++) {
    result = alphabet.charAt(Number(value % 62n)) + result;
    value /= 62n;
  }
  return result;
}

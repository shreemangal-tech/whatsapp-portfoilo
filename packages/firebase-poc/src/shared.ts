import { createHash } from 'node:crypto';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import type { Auth } from 'firebase-admin/auth';
import { z } from 'zod';

export const idSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
export const userSchema = z.object({
  active: z.boolean(),
  mustChangePassword: z.boolean(),
});
export const clinicSchema = z.object({
  active: z.boolean(),
  bookingsEnabled: z.boolean(),
  inboxEnabled: z.boolean(),
});
export const memberSchema = z.object({
  active: z.boolean(),
  bookingWrite: z.boolean(),
  inboxRead: z.boolean(),
});
export function key(parts: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}
export function docPath(
  clinicId: string,
  collection: string,
  id: string,
): string {
  return `clinics/${idSchema.parse(clinicId)}/${idSchema.parse(collection)}/${idSchema.parse(id)}`;
}
export interface Principal {
  uid: string;
}
export async function authenticate(
  auth: Auth,
  token: string,
): Promise<Principal> {
  try {
    const decoded = await auth.verifyIdToken(token, true);
    return { uid: idSchema.parse(decoded.uid) };
  } catch {
    throw new Error('UNAUTHENTICATED');
  }
}
export async function authorize(
  db: Firestore,
  tx: ConditionalTransaction,
  principal: Principal,
  clinicId: string,
): Promise<void> {
  const [user, clinic, member] = await tx.getAll(
    db.doc(`users/${idSchema.parse(principal.uid)}`),
    db.doc(`clinics/${idSchema.parse(clinicId)}`),
    db.doc(docPath(clinicId, 'members', principal.uid)),
  );
  const u = userSchema.safeParse(user?.data());
  const c = clinicSchema.safeParse(clinic?.data());
  const m = memberSchema.safeParse(member?.data());
  if (
    !u.success ||
    !c.success ||
    !m.success ||
    !u.data.active ||
    u.data.mustChangePassword ||
    !c.data.active ||
    !c.data.bookingsEnabled ||
    !m.data.active ||
    !m.data.bookingWrite
  ) {
    throw new Error('FORBIDDEN');
  }
}

// Callbacks remain free of external effects; the shared adapter fences reads.
export function transact<T>(
  db: Firestore,
  work: (tx: ConditionalTransaction) => Promise<T>,
): Promise<T> {
  return conditionalTransaction(db, work);
}

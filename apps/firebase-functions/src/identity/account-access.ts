import type { Firestore } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import { BackendError } from '../errors.js';
import { membershipRecordSchema, type UserRecord } from './identity-record.js';

export async function requireAccountAccess(
  db: Firestore,
  reader: Pick<ConditionalTransaction, 'getAll'>,
  uid: string,
  user: UserRecord,
): Promise<string[]> {
  const denied = () =>
    new BackendError(
      401,
      'AUTHENTICATION_FAILED',
      'Authentication credentials are invalid.',
    );
  if (user.status !== 'ACTIVE') throw denied();
  const snapshots = user.membershipClinics.length
    ? await reader.getAll(
        ...user.membershipClinics.map((id) =>
          db.doc(`clinics/${id}/members/${uid}`),
        ),
      )
    : [];
  const active = snapshots
    .map((doc) => ({
      doc,
      member: membershipRecordSchema.safeParse(doc.data()),
    }))
    .filter(
      ({ member }) =>
        member.success &&
        member.data.status === 'ACTIVE' &&
        member.data.userId === user.profile.id,
    );
  if (user.profile.platformRole === null && !active.length) throw denied();
  if (
    user.emailVerifiedAt === null &&
    active.some(({ member }) => member.success && member.data.role === 'OWNER')
  )
    throw denied();
  return active
    .map(({ doc }) => doc.ref.parent.parent?.id)
    .filter((id): id is string => id !== undefined);
}

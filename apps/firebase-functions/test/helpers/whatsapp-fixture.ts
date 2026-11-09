import { randomBytes, randomUUID } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { afterAll } from 'vitest';
import { conditionalTransaction } from '@clinic/firestore';
import { FirebaseAccessService } from '../../src/identity/access.service.js';
import { FirebaseAuthTokenProvider } from '../../src/identity/auth-token-provider.js';
import { FirebaseWhatsAppConnectionService } from '../../src/whatsapp/connection.service.js';
import { WhatsAppCredentialVault } from '../../src/whatsapp/credential-vault.js';
import {
  nativeWhatsAppConnectionSchema,
  whatsAppLookupKey,
} from '../../src/whatsapp/connection-records.js';

if (
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8280' ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9299'
)
  throw new Error('ISOLATED_EMULATORS_REQUIRED');
const firebase = initializeApp(
  { projectId: 'demo-clinic-firebase-backend' },
  `whatsapp-${randomUUID()}`,
);
const secondFirebase = initializeApp(
  { projectId: 'demo-clinic-firebase-backend' },
  `whatsapp-second-${randomUUID()}`,
);
const db = getFirestore(firebase),
  secondDb = getFirestore(secondFirebase),
  auth = getAuth(firebase);
const access = new FirebaseAccessService(auth, db),
  secondAccess = new FirebaseAccessService(auth, secondDb);
const authProvider = new FirebaseAuthTokenProvider(
  auth,
  'demo-key',
  '127.0.0.1:9299',
);
const vault = new WhatsAppCredentialVault(1, 'a'.repeat(64));
const scopes: { clinicId: string; uid: string; sid: string }[] = [],
  claims = new Set<string>();
const at = () => new Date().toISOString();
async function fixture(role = 'OWNER') {
  const clinicId = randomUUID(),
    uid = randomUUID(),
    sid = randomUUID();
  scopes.push({ clinicId, uid, sid });
  await auth.createUser({ uid });
  const batch = db.batch();
  batch.create(db.doc(`users/${uid}`), {
    status: 'ACTIVE',
    validAfterSeconds: 0,
    credentialVersion: 0,
    passwordHash: null,
    emailVerifiedAt: at(),
    membershipClinics: [clinicId],
    profile: {
      id: uid,
      email: `${uid}@example.invalid`,
      loginId: null,
      name: 'Synthetic connection operator',
      mustChangePassword: false,
      platformRole: null,
    },
  });
  batch.create(db.doc(`authSessions/${sid}`), {
    uid,
    userId: uid,
    credentialVersion: 0,
    refreshTokenHash: 'a'.repeat(64),
    previousRefreshTokenHash: null,
    previousRotatedAt: null,
    createdAt: at(),
    lastUsedAt: at(),
    expiresAt: new Date(Date.now() + 12 * 3600000).toISOString(),
    revokedAt: null,
  });
  batch.create(db.doc(`clinics/${clinicId}`), {
    id: clinicId,
    status: 'ACTIVE',
    deletedAt: null,
    timezone: 'UTC',
    currency: 'INR',
    entitlementMode: 'LEGACY_FULL_ACCESS',
  });
  batch.create(db.doc(`clinics/${clinicId}/members/${uid}`), {
    id: randomUUID(),
    userId: uid,
    role,
    status: 'ACTIVE',
    overrides: [],
    doctorId: null,
  });
  await batch.commit();
  const token = await authProvider.issue(uid, sid);
  return {
    clinicId,
    uid,
    sid,
    token,
    actor: await access.authenticate(`Bearer ${token}`),
  };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
function input(extra: Record<string, unknown> = {}) {
  const result = {
    accessToken: 'synthetic-access-' + randomUUID(),
    verifyToken: 'synthetic-verify-' + randomUUID(),
    wabaId: BigInt('0x' + randomBytes(10).toString('hex')).toString(),
    phoneNumberId: BigInt('0x' + randomBytes(10).toString('hex')).toString(),
    displayPhoneNumber: '+14155550100',
    businessAccountName: 'Synthetic provider business',
    ...extra,
  };
  claims.add('whatsappAccounts/' + whatsAppLookupKey(result.wabaId));
  if (typeof result.phoneNumberId === 'string')
    claims.add(
      'whatsappPhoneClaims/' + whatsAppLookupKey(result.phoneNumberId),
    );
  if (typeof result.verifyToken === 'string')
    claims.add('whatsappVerifyClaims/' + whatsAppLookupKey(result.verifyToken));
  return result;
}
function service(
  provider: ConstructorParameters<
    typeof FirebaseWhatsAppConnectionService
  >[3] = null,
  encryption: WhatsAppCredentialVault | null = vault,
) {
  return new FirebaseWhatsAppConnectionService(
    db,
    access,
    encryption,
    provider,
  );
}
const ref = (c: Fixture) =>
  db.doc(`clinics/${c.clinicId}/whatsappConnections/main`);
async function stored(c: Fixture) {
  return nativeWhatsAppConnectionSchema.parse((await ref(c).get()).data());
}
async function edit(c: Fixture, patch: Record<string, unknown>) {
  await conditionalTransaction(db, async (tx) => {
    await tx.getAll(db.doc(`clinics/${c.clinicId}`), ref(c));
    tx.update(ref(c), { ...patch, revision: randomUUID() });
    tx.update(db.doc(`clinics/${c.clinicId}`), {
      _whatsappFence: randomUUID(),
    });
  });
}
const audits = (c: Fixture) =>
  db.collection(`clinics/${c.clinicId}/auditLogs`).get();
afterAll(async () => {
  const cleanupScope = async (c: (typeof scopes)[number]) => {
    const collections = [
      'recordPurgeJobs',
      'recordPurgeClaims',
      'whatsappPurgedMessages',
      'payments',
      'clinicSubscriptions',
      'portalTokenClaims',
      'portalSessions',
      'portalVerificationChallenges',
      'appointmentNotificationJobs',
      'whatsappAutomationJobs',
      'whatsappAutomationReplies',
      'whatsappReadReceiptJobs',
      'whatsappTemplateSyncJobs',
      'whatsappTemplateSetupJobs',
      'whatsappTemplateMutationClaims',
      'platformAuditLogs',
      'whatsappOutboundJobs',
      'whatsappDeliveryRoutes',
      'whatsappDeliveryEvents',
      'whatsappProcessingLanes',
      'whatsappWebhookEvents',
      'whatsappSignupSessions',
      'whatsappPhoneClaims',
      'whatsappVerifyClaims',
      'whatsappOperations',
    ];
    const snapshots = await Promise.all(
      collections.map((collection) =>
        db.collection(collection).where('clinicId', '==', c.clinicId).get(),
      ),
    );
    const refs = snapshots.flatMap((snapshot) =>
      snapshot.docs.map((row) => row.ref),
    );
    for (const snapshot of snapshots)
      for (const row of snapshot.docs)
        if (row.ref.parent.id === 'whatsappSignupSessions') {
          const hash: unknown = row.data().stateHash;
          if (typeof hash === 'string')
            refs.push(db.doc('whatsappSignupStates/' + hash));
        }
    refs.push(
      db.doc(`users/${c.uid}`),
      db.doc(`authSessions/${c.sid}`),
      db.doc(`entitlementReconciliations/${c.clinicId}`),
      db.doc(`whatsappSignupGates/${c.clinicId}`),
    );
    for (let i = 0; i < refs.length; i += 450) {
      const batch = db.batch();
      for (const ref of refs.slice(i, i + 450)) batch.delete(ref);
      await batch.commit();
    }
    await Promise.all([
      db.recursiveDelete(db.doc(`clinics/${c.clinicId}`)),
      auth.deleteUser(c.uid),
    ]);
  };
  // Await every owned scope before another suite can query the clinic registry.
  for (let i = 0; i < scopes.length; i += 4)
    await Promise.all(scopes.slice(i, i + 4).map(cleanupScope));
  if (
    scopes.length &&
    (
      await db.getAll(
        ...scopes.map((scope) => db.doc(`clinics/${scope.clinicId}`)),
      )
    ).some((snapshot) => snapshot.exists)
  )
    throw new Error('WHATSAPP_FIXTURE_CLEANUP_INCOMPLETE');
  const claimPaths = [...claims];
  for (let i = 0; i < claimPaths.length; i += 450) {
    const batch = db.batch();
    for (const path of claimPaths.slice(i, i + 450)) batch.delete(db.doc(path));
    await batch.commit();
  }
  await secondDb.terminate();
  await db.terminate();
  await deleteApp(secondFirebase);
  await deleteApp(firebase);
}, 60000);

export {
  auth,
  db,
  secondDb,
  access,
  secondAccess,
  authProvider,
  vault,
  fixture,
  input,
  service,
  ref,
  stored,
  edit,
  audits,
  at,
};
export type { Fixture };

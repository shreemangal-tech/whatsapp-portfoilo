import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import { z } from 'zod';
import {
  effectivePermissions,
  permissionsContain,
  type AuthenticatedUser,
  type ClinicPermission,
  featuresForPermissions,
  timezoneSchema,
  currencySchema,
  type PlanFeatureKey,
} from '@clinic/contracts';
import {
  authSessionSchema,
  firebaseUidSchema as uidSchema,
  userRecordSchema,
  membershipRecordSchema as membershipSchema,
} from './identity-record.js';
import { requireAccountAccess } from './account-access.js';
import { ACCESS_TTL_SECONDS } from './auth-session.service.js';
import { BackendError, forbidden } from '../errors.js';
import { FirebaseEntitlementService } from '../billing/entitlement.service.js';
import { doctorLinkSchema } from './doctor-link-record.js';

const clinicAccessSchema = z.object({
  status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED']),
  deletedAt: z.string().nullable(),
  timezone: timezoneSchema,
  currency: currencySchema,
});
export interface FirebaseActor {
  uid: string;
  sessionId: string;
  issuedAt: number;
  user: AuthenticatedUser;
}
export class FirebaseAccessService {
  constructor(
    private readonly auth: Auth,
    private readonly db: Firestore,
    private readonly entitlements = new FirebaseEntitlementService(db),
  ) {}

  async authenticate(
    authorization: string | undefined,
  ): Promise<FirebaseActor> {
    const [scheme, token, extra] = authorization?.split(' ') ?? [];
    if (scheme !== 'Bearer' || !token || extra !== undefined)
      throw this.unauthenticated();
    try {
      const decoded = await this.auth.verifyIdToken(token, true);
      const uid = uidSchema.parse(decoded.uid);
      const sessionId = z.uuid().parse(decoded.appSessionId);
      const [userDoc, sessionDoc] = await this.db.getAll(
        this.db.doc(`users/${uid}`),
        this.db.doc(`authSessions/${sessionId}`),
      );
      const record = userRecordSchema.parse(userDoc?.data());
      const session = authSessionSchema.parse(sessionDoc?.data());
      const now = Date.now();
      if (
        decoded.iat > Math.floor(now / 1000) + 30 ||
        now / 1000 - decoded.iat >= ACCESS_TTL_SECONDS ||
        decoded.iat <= record.validAfterSeconds ||
        session.uid !== uid ||
        session.userId !== record.profile.id ||
        session.credentialVersion !== record.credentialVersion ||
        session.revokedAt !== null ||
        Date.parse(session.expiresAt) <= now
      )
        throw this.unauthenticated();
      await requireAccountAccess(this.db, this.db, uid, record);
      return { uid, sessionId, issuedAt: decoded.iat, user: record.profile };
    } catch {
      throw this.unauthenticated();
    }
  }

  async clinic(
    tx: Pick<ConditionalTransaction, 'getAll'>,
    actor: FirebaseActor,
    clinicId: string,
    required: readonly ClinicPermission[],
  ) {
    const id = z.uuid().safeParse(clinicId);
    if (!id.success)
      throw new BackendError(
        403,
        'TENANT_MISMATCH',
        'The requested clinic is not available to this user.',
      );
    const [userSnapshot, clinicSnapshot, membershipSnapshot, sessionSnapshot] =
      await tx.getAll(
        this.db.doc(`users/${uidSchema.parse(actor.uid)}`),
        this.db.doc(`clinics/${id.data}`),
        this.db.doc(`clinics/${id.data}/members/${actor.uid}`),
        this.db.doc(`authSessions/${z.uuid().parse(actor.sessionId)}`),
      );
    const session = authSessionSchema.safeParse(sessionSnapshot?.data());
    const user = userRecordSchema.safeParse(userSnapshot?.data());
    const clinic = clinicAccessSchema.safeParse(clinicSnapshot?.data());
    const membership = membershipSchema.safeParse(
      user.success && user.data.profile.platformRole === 'PLATFORM_OWNER'
        ? {
            id: user.data.profile.id,
            userId: user.data.profile.id,
            role: 'OWNER',
            status: 'ACTIVE',
            overrides: [],
            doctorId: null,
          }
        : membershipSnapshot?.data(),
    );
    if (
      !session.success ||
      !user.success ||
      !clinic.success ||
      !membership.success ||
      user.data.status !== 'ACTIVE' ||
      session.data.uid !== actor.uid ||
      session.data.userId !== actor.user.id ||
      session.data.revokedAt !== null ||
      Date.parse(session.data.expiresAt) <= Date.now() ||
      session.data.credentialVersion !== user.data.credentialVersion ||
      Date.now() / 1000 - actor.issuedAt >= ACCESS_TTL_SECONDS ||
      actor.issuedAt <= user.data.validAfterSeconds ||
      user.data.profile.id !== actor.user.id ||
      clinic.data.status !== 'ACTIVE' ||
      clinic.data.deletedAt !== null ||
      membership.data.status !== 'ACTIVE' ||
      membership.data.userId !== user.data.profile.id
    )
      throw new BackendError(
        403,
        'TENANT_MISMATCH',
        'The requested clinic is not available to this user.',
      );
    await requireAccountAccess(this.db, tx, actor.uid, user.data);
    if (user.data.profile.mustChangePassword)
      throw new BackendError(
        403,
        'PASSWORD_CHANGE_REQUIRED',
        'Change your password before continuing.',
      );
    const permissions = effectivePermissions(
      membership.data.role,
      membership.data.overrides,
    );
    if (!permissionsContain(permissions, required)) throw forbidden();
    await this.entitlements.assertFeatures(
      tx,
      id.data,
      featuresForPermissions(required),
    );
    return {
      clinicId: id.data,
      membershipId: membership.data.id,
      role: membership.data.role,
      permissions,
      doctorId: membership.data.doctorId,
      timezone: clinic.data.timezone,
      currency: clinic.data.currency,
    };
  }

  async doctor(
    tx: Pick<ConditionalTransaction, 'getAll'>,
    actor: FirebaseActor,
    clinicId: string,
    requiredFeatures: readonly PlanFeatureKey[] = [],
  ) {
    const clinic = await this.clinic(tx, actor, clinicId, ['CLINIC_READ']);
    if (clinic.role !== 'DOCTOR' || clinic.doctorId === null)
      throw new BackendError(
        403,
        'DOCTOR_PROFILE_ACCESS_DENIED',
        'An active linked Doctor profile is required.',
      );
    const [snapshot] = await tx.getAll(
      this.db.doc(`clinics/${clinicId}/doctors/${clinic.doctorId}`),
    );
    const doctor = doctorLinkSchema.safeParse(snapshot?.data());
    if (
      !doctor.success ||
      doctor.data.id !== clinic.doctorId ||
      doctor.data.userId !== actor.user.id ||
      !doctor.data.isActive ||
      doctor.data.deletedAt !== null
    )
      throw new BackendError(
        403,
        'DOCTOR_PROFILE_ACCESS_DENIED',
        'An active linked Doctor profile is required.',
      );
    await this.entitlements.assertFeatures(tx, clinicId, requiredFeatures);
    return { ...clinic, doctorId: doctor.data.id };
  }
  async currentUser(
    actor: FirebaseActor,
    reader: Pick<ConditionalTransaction, 'getAll'> = this.db,
  ) {
    const [userDoc, sessionDoc] = await reader.getAll(
      this.db.doc(`users/${actor.uid}`),
      this.db.doc(`authSessions/${actor.sessionId}`),
    );
    const user = userRecordSchema.parse(userDoc?.data());
    const session = authSessionSchema.parse(sessionDoc?.data());
    await requireAccountAccess(this.db, reader, actor.uid, user);
    if (
      session.uid !== actor.uid ||
      session.userId !== actor.user.id ||
      user.profile.id !== actor.user.id ||
      session.revokedAt !== null ||
      Date.parse(session.expiresAt) <= Date.now() ||
      session.credentialVersion !== user.credentialVersion ||
      Date.now() / 1000 - actor.issuedAt >= ACCESS_TTL_SECONDS ||
      user.status !== 'ACTIVE' ||
      actor.issuedAt <= user.validAfterSeconds
    )
      throw forbidden();
    return user;
  }
  async requirePlatformOwner(
    actor: FirebaseActor,
    reader: Pick<ConditionalTransaction, 'getAll'> = this.db,
  ): Promise<void> {
    const user = await this.currentUser(actor, reader);
    if (
      user.profile.platformRole !== 'PLATFORM_OWNER' ||
      user.profile.mustChangePassword
    )
      throw forbidden();
  }
  async platformClinic(
    reader: Pick<ConditionalTransaction, 'getAll'>,
    actor: FirebaseActor,
    clinicId: string,
  ): Promise<void> {
    if (!z.uuid().safeParse(clinicId).success)
      throw new BackendError(
        400,
        'CLINIC_SCOPE_REQUIRED',
        'Choose a clinic for these records.',
      );
    await this.requirePlatformOwner(actor, reader);
    const [snapshot] = await reader.getAll(this.db.doc('clinics/' + clinicId));
    const clinic = z
      .object({ id: z.uuid(), purgeJobId: z.uuid().optional() })
      .safeParse(snapshot?.data());
    if (
      !clinic.success ||
      clinic.data.id !== clinicId ||
      clinic.data.purgeJobId
    )
      throw new BackendError(404, 'CLINIC_NOT_FOUND', 'Clinic not found.');
  }
  private unauthenticated(): BackendError {
    return new BackendError(
      401,
      'AUTHENTICATION_FAILED',
      'Authentication is required.',
    );
  }
}

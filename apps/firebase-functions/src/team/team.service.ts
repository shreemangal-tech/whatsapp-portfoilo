import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import { Argon2PasswordHasher } from '@clinic/security';
import { z } from 'zod';
import {
  teamMemberSchema,
  updateTeamMemberSchema,
  replaceStaffPermissionsSchema,
  resetStaffPasswordSchema,
  describeStaffPermissions,
  overridesForDesiredPermissions,
  type ClinicPermission,
} from '@clinic/contracts';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import type { FirebaseEntitlementService } from '../billing/entitlement.service.js';
import type { StaffIdentityService } from '../identity/staff-identity.service.js';
import { pendingStaffIdentity } from '../identity/staff-identity.service.js';
import {
  userRecordSchema,
  firebaseUidSchema,
} from '../identity/identity-record.js';
import { identityKey } from '../identity/auth-session.service.js';
import { BackendError } from '../errors.js';
import {
  createStaffSchema,
  teamMembershipSchema,
  doctorLinkSchema,
} from './team-records.js';

const invalid = () =>
  new BackendError(400, 'INVALID_INPUT', 'The request body is invalid.');
const notFound = () =>
  new BackendError(404, 'TEAM_MEMBER_NOT_FOUND', 'Team member not found.');
const protectedOwner = () =>
  new BackendError(
    409,
    'TEAM_OWNER_PROTECTED',
    'Owner memberships cannot be changed from team settings.',
  );
const retired = () =>
  new BackendError(
    400,
    'CLINIC_ADMIN_ROLE_RETIRED',
    'The Manager/Admin role has been retired. Use Receptionist and assign the needed permissions instead.',
  );
export class FirebaseTeamService {
  constructor(
    private readonly db: Firestore,
    private readonly access: FirebaseAccessService,
    private readonly entitlements: FirebaseEntitlementService,
    private readonly identities: StaffIdentityService,
    private readonly passwords = new Argon2PasswordHasher(),
  ) {}

  async list(actor: FirebaseActor, clinicId: string) {
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId, ['TEAM_MANAGE']);
      const docs = await tx.query(
        this.db.collection(`clinics/${clinicId}/members`),
        this.db.doc(`clinics/${clinicId}`),
      );
      const result = [];
      for (const doc of docs.docs) {
        const member = teamMembershipSchema.parse(doc.data());
        const user = userRecordSchema.parse(
          (
            await tx.get(
              this.db.doc(`users/${firebaseUidSchema.parse(doc.id)}`),
            )
          ).data(),
        );
        const doctor =
          member.doctorId === null
            ? null
            : doctorLinkSchema.parse(
                (
                  await tx.get(
                    this.db.doc(
                      `clinics/${clinicId}/doctors/${member.doctorId}`,
                    ),
                  )
                ).data(),
              );
        if (
          member.userId !== user.profile.id ||
          (doctor !== null && doctor.id !== member.doctorId) ||
          (doctor !== null && doctor.userId !== user.profile.id)
        )
          throw new BackendError(
            503,
            'DEPENDENCY_NOT_READY',
            'The team identity link is inconsistent.',
          );
        result.push(this.serialize(member, user, doctor));
      }
      const order = { OWNER: 0, ADMIN: 1, RECEPTIONIST: 2, DOCTOR: 3 };
      return result.sort(
        (a, b) =>
          order[a.role] - order[b.role] ||
          a.name.localeCompare(b.name) ||
          a.id.localeCompare(b.id),
      );
    });
  }

  async create(actor: FirebaseActor, clinicId: string, raw: unknown) {
    const parsed = createStaffSchema.safeParse(raw);
    if (!parsed.success) throw invalid();
    const input = parsed.data;
    if (input.role === 'ADMIN') throw retired();
    await conditionalTransaction(this.db, (tx) =>
      this.scope(tx, actor, clinicId, ['TEAM_MANAGE']),
    );
    const secret = input.initialPassword;
    const hash =
      secret === undefined ? null : await this.passwords.hash(secret);
    const proposedUid = randomUUID();
    const membershipId = randomUUID();
    const created = await conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId, ['TEAM_MANAGE']);
      const identifier =
        input.role === 'DOCTOR'
          ? input.loginId
          : input.email.trim().toLowerCase();
      const kind = input.role === 'DOCTOR' ? 'loginId' : 'email';
      const claimRef = this.db.doc(
        `identityLookup/${identityKey(kind, identifier)}`,
      );
      const [claim, alias] = await tx.getAll(
        claimRef,
        this.db.doc(
          `identityLookup/${identityKey(kind === 'email' ? 'loginId' : 'email', identifier)}`,
        ),
      );
      let doctor: z.infer<typeof doctorLinkSchema> | null = null;
      if (input.role === 'DOCTOR') {
        const doc = await tx.get(
          this.db.doc(`clinics/${clinicId}/doctors/${input.doctorId}`),
        );
        if (!doc.exists)
          throw new BackendError(
            404,
            'DOCTOR_PROFILE_NOT_FOUND',
            'Doctor profile not found.',
          );
        doctor = doctorLinkSchema.parse(doc.data());
        if (doctor.id !== input.doctorId)
          throw new BackendError(
            503,
            'DEPENDENCY_NOT_READY',
            'The Doctor profile identity is inconsistent.',
          );
        if (!doctor.isActive || doctor.deletedAt !== null)
          throw new BackendError(
            409,
            'DOCTOR_PROFILE_INACTIVE',
            'Reactivate the doctor profile before creating its login.',
          );
        if (doctor.userId !== null)
          throw new BackendError(
            409,
            'DOCTOR_PROFILE_LINK_CONFLICT',
            'That doctor profile already has a login.',
          );
        if (claim?.exists || alias?.exists)
          throw new BackendError(
            409,
            'STAFF_LOGIN_ID_CONFLICT',
            'That login ID is already in use.',
          );
      }
      const uid = claim?.exists
        ? firebaseUidSchema.parse(claim.data()?.uid)
        : proposedUid;
      const userRef = this.db.doc(`users/${uid}`);
      const memberRef = this.db.doc(`clinics/${clinicId}/members/${uid}`);
      const [userDoc, memberDoc, identityJob] = await tx.getAll(
        userRef,
        memberRef,
        this.db.doc(`staffIdentityJobs/${uid}`),
      );
      if (memberDoc?.exists)
        throw new BackendError(
          409,
          'TEAM_MEMBER_CONFLICT',
          'That user is already a clinic team member.',
        );
      const existing = claim?.exists
        ? userRecordSchema.parse(userDoc?.data())
        : null;
      if (
        (existing !== null && existing.profile.email !== identifier) ||
        (alias?.exists && alias.data()?.uid !== uid) ||
        (!claim?.exists && userDoc?.exists)
      )
        throw new BackendError(
          409,
          'TEAM_MEMBER_CONFLICT',
          'That identity is already in use.',
        );
      if (existing === null && hash === null)
        throw new BackendError(
          400,
          'TEAM_INITIAL_PASSWORD_REQUIRED',
          'An initial password is required for a new user.',
        );
      if (input.role === 'RECEPTIONIST')
        await this.entitlements.capacity(tx, clinicId, 'receptionist');
      const user =
        existing ??
        userRecordSchema.parse({
          profile: {
            id: uid,
            email: input.role === 'DOCTOR' ? null : identifier,
            loginId: input.role === 'DOCTOR' ? identifier : null,
            name:
              doctor?.name ??
              (input.role === 'RECEPTIONIST' ? input.name.trim() : ''),
            mustChangePassword: true,
            platformRole: null,
          },
          status: 'ACTIVE',
          validAfterSeconds: 0,
          credentialVersion: 0,
          passwordHash: hash,
          emailVerifiedAt: null,
          membershipClinics: [clinicId],
        });
      const member = teamMembershipSchema.parse({
        id: membershipId,
        userId: user.profile.id,
        role: input.role,
        status: 'ACTIVE',
        overrides: [],
        doctorId: doctor?.id ?? null,
        createdAt: new Date().toISOString(),
      });
      if (existing === null) {
        tx.create(userRef, user);
        tx.create(claimRef, { uid });
      } else
        tx.update(userRef, {
          membershipClinics: [
            ...new Set([...user.membershipClinics, clinicId]),
          ],
        });
      tx.create(memberRef, member);
      if (!identityJob?.exists)
        tx.create(
          this.db.doc(`staffIdentityJobs/${uid}`),
          pendingStaffIdentity(uid),
        );
      if (doctor !== null)
        tx.update(this.db.doc(`clinics/${clinicId}/doctors/${doctor.id}`), {
          userId: user.profile.id,
        });
      this.touch(tx, clinicId);
      this.audit(
        tx,
        actor,
        clinicId,
        doctor ? 'DOCTOR_USER_LINKED' : 'TEAM_MEMBER_ADDED',
        doctor?.id ?? member.id,
        {
          role: member.role,
          userId: member.userId,
          doctorId: member.doctorId,
          initialPasswordApplied: existing === null,
        },
        doctor ? 'DOCTOR' : 'CLINIC_USER',
      );
      return {
        uid,
        public: teamMemberSchema.parse({
          ...this.serialize(
            member,
            user,
            doctor === null ? null : { ...doctor, userId: user.profile.id },
          ),
          initialPasswordApplied: existing === null,
        }),
      };
    });
    await this.identities.ensure(created.uid, created.public.id);
    return created.public;
  }

  async update(
    actor: FirebaseActor,
    clinicId: string,
    membershipId: string,
    raw: unknown,
    platform = false,
  ) {
    const input = updateTeamMemberSchema.strict().safeParse(raw);
    if (!input.success) throw invalid();
    if (input.data.role === 'ADMIN') throw retired();
    const updated = await conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId, ['TEAM_MANAGE'], platform);
      const target = await this.target(tx, clinicId, membershipId);
      this.mutable(target.member);
      if (target.member.role === 'DOCTOR' && input.data.role !== undefined)
        throw new BackendError(
          409,
          'DOCTOR_ROLE_CHANGE_NOT_ALLOWED',
          'A linked Doctor account cannot be converted to another role.',
        );
      const after = {
        ...target.member,
        role: input.data.role ?? target.member.role,
        status: input.data.status ?? target.member.status,
      };
      if (
        after.role === 'RECEPTIONIST' &&
        after.status === 'ACTIVE' &&
        !(
          target.member.role === 'RECEPTIONIST' &&
          target.member.status === 'ACTIVE'
        )
      )
        await this.entitlements.capacity(tx, clinicId, 'receptionist');
      const identityJob = await tx.get(
        this.db.doc(`staffIdentityJobs/${target.uid}`),
      );
      tx.update(target.ref, { role: after.role, status: after.status });
      if (after.status === 'ACTIVE' && identityJob.data()?.status !== 'READY')
        tx.set(identityJob.ref, pendingStaffIdentity(target.uid));
      this.touch(tx, clinicId);
      this.audit(tx, actor, clinicId, 'TEAM_MEMBER_UPDATED', membershipId, {
        before: { role: target.member.role, status: target.member.status },
        after: { role: after.role, status: after.status },
        userId: target.user.profile.id,
      });
      return {
        uid: target.uid,
        active: after.status === 'ACTIVE',
        public: this.serialize(after, target.user, target.doctor),
      };
    });
    if (updated.active)
      await this.identities.ensure(updated.uid, updated.public.id);
    return updated.public;
  }
  async permissions(
    actor: FirebaseActor,
    clinicId: string,
    membershipId: string,
  ) {
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId, ['STAFF_PERMISSIONS_MANAGE']);
      const target = await this.target(tx, clinicId, membershipId);
      this.mutable(target.member);
      return describeStaffPermissions(
        target.member.id,
        target.member.role,
        target.member.overrides,
      );
    });
  }
  async replacePermissions(
    actor: FirebaseActor,
    clinicId: string,
    membershipId: string,
    raw: unknown,
  ) {
    const input = replaceStaffPermissionsSchema.strict().safeParse(raw);
    if (!input.success) throw invalid();
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId, ['STAFF_PERMISSIONS_MANAGE']);
      const target = await this.target(tx, clinicId, membershipId);
      this.mutable(target.member);
      const overrides = overridesForDesiredPermissions(
        target.member.role,
        input.data.permissions,
      ).map((item) => ({
        permissionKey: item.permission,
        allowed: item.allowed,
      }));
      const before = describeStaffPermissions(
        target.member.id,
        target.member.role,
        target.member.overrides,
      );
      const after = describeStaffPermissions(
        target.member.id,
        target.member.role,
        overrides,
      );
      tx.update(target.ref, { overrides });
      this.touch(tx, clinicId);
      this.audit(
        tx,
        actor,
        clinicId,
        'STAFF_PERMISSIONS_UPDATED',
        membershipId,
        {
          before: before.effectivePermissions,
          after: after.effectivePermissions,
        },
      );
      return after;
    });
  }
  async resetPassword(
    actor: FirebaseActor,
    clinicId: string,
    membershipId: string,
    raw: unknown,
  ) {
    const input = resetStaffPasswordSchema.strict().safeParse(raw);
    if (!input.success) throw invalid();
    await conditionalTransaction(this.db, (tx) =>
      this.scope(tx, actor, clinicId, ['TEAM_MANAGE']),
    );
    const hash = await this.passwords.hash(input.data.temporaryPassword);
    const uid = await conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId, ['TEAM_MANAGE']);
      const target = await this.target(tx, clinicId, membershipId);
      this.mutable(target.member);
      if (
        target.user.profile.platformRole !== null ||
        target.user.membershipClinics.some((id) => id !== clinicId)
      )
        throw new BackendError(
          409,
          'STAFF_PASSWORD_RESET_NOT_ALLOWED',
          'This account has protected or cross-clinic access and cannot be reset here.',
        );
      tx.update(this.db.doc(`users/${target.uid}`), {
        passwordHash: hash,
        credentialVersion: target.user.credentialVersion + 1,
        profile: { ...target.user.profile, mustChangePassword: true },
      });
      tx.set(this.db.doc(`ownerCredentialGates/${target.uid}`), {
        activation: null,
        reset: null,
      });
      tx.set(
        this.db.doc(`staffIdentityJobs/${target.uid}`),
        pendingStaffIdentity(target.uid),
      );
      this.touch(tx, clinicId);
      this.audit(
        tx,
        actor,
        clinicId,
        'STAFF_PASSWORD_RESET',
        target.user.profile.id,
        { mustChangePassword: true, sessionsRevoked: true },
        'USER',
      );
      return { uid: target.uid, active: target.member.status === 'ACTIVE' };
    });
    if (uid.active) await this.identities.ensure(uid.uid, membershipId);
    return {
      message:
        'Temporary password set. The staff member must change it at next sign-in.',
    };
  }

  private async scope(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    clinicId: string,
    required: readonly ClinicPermission[],
    platform = false,
  ) {
    if (!clinicId)
      throw new BackendError(
        400,
        'CLINIC_CONTEXT_REQUIRED',
        'A valid clinic context is required.',
      );
    if (platform) return this.access.platformClinic(tx, actor, clinicId);
    return this.access.clinic(tx, actor, clinicId, required);
  }
  private async target(
    tx: ConditionalTransaction,
    clinicId: string,
    id: string,
  ) {
    if (!z.uuid().safeParse(id).success) throw invalid();
    const matches = await tx.query(
      this.db
        .collection(`clinics/${clinicId}/members`)
        .where('id', '==', id)
        .limit(2),
      this.db.doc(`clinics/${clinicId}`),
    );
    const doc = matches.docs[0];
    if (!doc || matches.size !== 1 || doc.data().purgeJobId !== undefined)
      throw notFound();
    const member = teamMembershipSchema.parse(doc.data());
    const uid = firebaseUidSchema.parse(doc.id);
    const user = userRecordSchema.parse(
      (await tx.get(this.db.doc(`users/${uid}`))).data(),
    );
    const doctor =
      member.doctorId === null
        ? null
        : doctorLinkSchema.parse(
            (
              await tx.get(
                this.db.doc(`clinics/${clinicId}/doctors/${member.doctorId}`),
              )
            ).data(),
          );
    if (
      member.userId !== user.profile.id ||
      (doctor !== null && doctor.id !== member.doctorId) ||
      (doctor !== null && doctor.userId !== user.profile.id)
    )
      throw new BackendError(
        503,
        'DEPENDENCY_NOT_READY',
        'The team identity link is inconsistent.',
      );
    return { ref: doc.ref, uid, member, user, doctor };
  }
  private mutable(member: z.infer<typeof teamMembershipSchema>) {
    if (member.role === 'OWNER') throw protectedOwner();
  }
  private serialize(
    member: z.infer<typeof teamMembershipSchema>,
    user: z.infer<typeof userRecordSchema>,
    doctor: z.infer<typeof doctorLinkSchema> | null,
  ) {
    return teamMemberSchema.parse({
      id: member.id,
      userId: member.userId,
      name: user.profile.name,
      email: user.profile.email,
      loginId: user.profile.loginId,
      mustChangePassword: user.profile.mustChangePassword,
      role: member.role,
      status: member.status === 'INACTIVE' ? 'DISABLED' : member.status,
      createdAt: member.createdAt,
      doctorProfile:
        doctor === null
          ? null
          : { id: doctor.id, isActive: doctor.isActive, name: doctor.name },
    });
  }
  private touch(tx: ConditionalTransaction, clinicId: string) {
    tx.update(this.db.doc(`clinics/${clinicId}`), {
      _staffFence: randomUUID(),
    });
  }
  private audit(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    clinicId: string,
    action: string,
    entityId: string,
    metadata: Record<string, unknown>,
    entityType = 'CLINIC_USER',
  ) {
    tx.create(this.db.doc(`clinics/${clinicId}/auditLogs/${randomUUID()}`), {
      action,
      actorUserId: actor.user.id,
      entityId,
      entityType,
      metadata,
      createdAt: new Date().toISOString(),
    });
  }
}

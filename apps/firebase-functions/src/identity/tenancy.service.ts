import type { Firestore } from 'firebase-admin/firestore';
import { conditionalTransaction } from '@clinic/firestore';
import { z } from 'zod';
import { clinicMembershipSchema, clinicContextSchema } from '@clinic/contracts';
import type { FirebaseAccessService, FirebaseActor } from './access.service.js';
import type { FirebaseEntitlementService } from '../billing/entitlement.service.js';
import { membershipRecordSchema } from './identity-record.js';
import { clinicRecordSchema } from '../platform/clinic-record.js';
import { BackendError } from '../errors.js';

export class FirebaseTenancyService {
  constructor(
    private readonly db: Firestore,
    private readonly access: FirebaseAccessService,
    private readonly entitlements: FirebaseEntitlementService,
  ) {}
  async memberships(actor: FirebaseActor) {
    const user = await this.access.currentUser(actor);
    if (user.profile.mustChangePassword)
      throw new BackendError(
        403,
        'PASSWORD_CHANGE_REQUIRED',
        'Change your password before continuing.',
      );
    const candidates =
      user.profile.platformRole === 'PLATFORM_OWNER'
        ? (
            await this.db
              .collection('clinics')
              .where('status', '==', 'ACTIVE')
              .get()
          ).docs
        : await Promise.all(
            user.membershipClinics.map((id) =>
              this.db.doc(`clinics/${id}`).get(),
            ),
          );
    const result = [];
    for (const doc of candidates) {
      const clinic = clinicRecordSchema.safeParse(doc.data());
      if (
        !clinic.success ||
        clinic.data.status !== 'ACTIVE' ||
        clinic.data.deletedAt !== null
      )
        continue;
      const member = membershipRecordSchema.safeParse(
        (
          await this.db.doc(`clinics/${doc.id}/members/${actor.uid}`).get()
        ).data(),
      );
      if (
        user.profile.platformRole !== 'PLATFORM_OWNER' &&
        (!member.success ||
          member.data.status !== 'ACTIVE' ||
          member.data.userId !== user.profile.id)
      )
        continue;
      result.push(
        clinicMembershipSchema.parse({
          id:
            user.profile.platformRole === 'PLATFORM_OWNER'
              ? doc.id
              : member.success
                ? member.data.id
                : null,
          role:
            user.profile.platformRole === 'PLATFORM_OWNER'
              ? 'OWNER'
              : member.success
                ? member.data.role
                : null,
          clinic: {
            id: doc.id,
            name: clinic.data.name,
            slug: clinic.data.slug,
            timezone: clinic.data.timezone,
            currency: clinic.data.currency,
          },
        }),
      );
    }
    const current = await this.access.currentUser(actor);
    if (
      user.profile.platformRole === 'PLATFORM_OWNER' &&
      current.profile.platformRole !== 'PLATFORM_OWNER'
    )
      throw new BackendError(403, 'FORBIDDEN', 'Clinic access changed.');
    return result.sort(
      (a, b) =>
        a.clinic.name.localeCompare(b.clinic.name) || a.id.localeCompare(b.id),
    );
  }
  async context(actor: FirebaseActor, selected: string | undefined) {
    if (selected === undefined)
      throw new BackendError(
        400,
        'CLINIC_CONTEXT_REQUIRED',
        'A valid clinic context is required.',
      );
    if (!z.uuid().safeParse(selected).success)
      throw new BackendError(
        403,
        'TENANT_MISMATCH',
        'The requested clinic is not available to this user.',
      );
    return conditionalTransaction(this.db, async (tx) => {
      const context = await this.access.clinic(tx, actor, selected, [
        'CLINIC_READ',
      ]);
      return clinicContextSchema.parse({
        ...context,
        entitlement: await this.entitlements.get(tx, selected),
      });
    });
  }
}

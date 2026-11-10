import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import {
  businessProfileSchema,
  updateBusinessProfileSchema,
  type BusinessProfile,
} from '@clinic/contracts';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import { BackendError, forbidden } from '../errors.js';
import { nativeClinicProfileSchema } from '../clinic/clinic-settings.service.js';

/**
 * The business profile is additive to the imported tenant record.
 * No clinic/doctor data is destroyed during the product migration.
 */
export class FirebaseBusinessProfileService {
  constructor(
    private readonly db: Firestore,
    private readonly access: FirebaseAccessService,
    private readonly now = () => new Date(),
  ) {}

  async get(
    actor: FirebaseActor,
    businessId: string,
  ): Promise<BusinessProfile> {
    return conditionalTransaction(this.db, async (tx) => {
      await this.authorize(tx, actor, businessId, 'CLINIC_READ');
      return this.readProfile(tx, actor, businessId);
    });
  }

  async update(
    actor: FirebaseActor,
    businessId: string,
    input: unknown,
  ): Promise<BusinessProfile> {
    const parsed = updateBusinessProfileSchema.safeParse(input);
    if (!parsed.success)
      throw new BackendError(
        400,
        'INVALID_BUSINESS_PROFILE',
        'Check the business profile details.',
        {
          details: parsed.error.issues.map(({ path, code, message }) => ({
            path: path.map(String),
            code,
            message,
          })),
        },
      );
    return conditionalTransaction(this.db, async (tx) => {
      await this.authorize(tx, actor, businessId, 'CLINIC_UPDATE');
      const previous = await this.readProfile(tx, actor, businessId);
      const after = businessProfileSchema.parse({
        ...previous,
        ...parsed.data,
        updatedAt: this.now().toISOString(),
      });
      tx.set(this.db.doc(`clinics/${businessId}/settings/business`), after);
      tx.create(
        this.db.doc(`clinics/${businessId}/auditLogs/${randomUUID()}`),
        {
          clinicId: businessId,
          actorUserId: actor.user.id,
          action: 'BUSINESS_PROFILE_UPDATED',
          entityType: 'BusinessProfile',
          entityId: businessId,
          before: previous,
          after,
          createdAt: after.updatedAt,
        },
      );
      return after;
    });
  }

  private async authorize(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    businessId: string,
    permission: 'CLINIC_READ' | 'CLINIC_UPDATE',
  ): Promise<void> {
    // The supplied ID is merely a context selector, never authorization.
    const membership = await this.access.clinic(tx, actor, businessId, [
      permission,
    ]);
    if (membership.role !== 'OWNER') throw forbidden();
  }

  private async readProfile(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    businessId: string,
  ): Promise<BusinessProfile> {
    const [businessSnapshot, tenantSnapshot] = await tx.getAll(
      this.db.doc(`clinics/${businessId}/settings/business`),
      this.db.doc(`clinics/${businessId}`),
    );
    // Every read is scoped by the verified membership above.
    const tenant = nativeClinicProfileSchema.parse(tenantSnapshot?.data());
    if (tenant.id !== businessId)
      throw new BackendError(403, 'TENANT_MISMATCH', 'Business access denied.');
    if (businessSnapshot?.exists)
      return businessProfileSchema.parse(businessSnapshot.data());
    return businessProfileSchema.parse({
      id: businessId,
      name: tenant.name,
      ownerName: actor.user.name,
      category: 'OTHER',
      description: '',
      website: null,
      address: null,
      timezone: tenant.timezone,
      phone: tenant.phone,
      email: tenant.email,
      updatedAt: tenant.updatedAt,
    });
  }
}

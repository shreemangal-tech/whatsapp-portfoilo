import { randomUUID } from 'node:crypto';
import type { Firestore, Query } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import {
  deletionResultSchema,
  type DeletionResource,
  type DeletionRecord,
} from '@clinic/contracts';
import { z } from 'zod';
import { BackendError } from '../errors.js';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import type { FirebaseCatalogService } from '../catalog/catalog.service.js';
import type { FirebaseTeamService } from '../team/team.service.js';
import type { FirebasePlanService } from '../billing/plan.service.js';
import { DeletionReader } from './deletion-reader.js';
import {
  deletionPermissions,
  deletionQuerySchema,
  deletionResource,
  deletionId,
  deletionInvalid,
  deletionDataInvalid,
  deletionBlocked,
} from './deletion-records.js';

export class FirebaseRecordDeletion {
  constructor(
    readonly db: Firestore,
    readonly access: FirebaseAccessService,
    readonly catalog: FirebaseCatalogService,
    readonly team: FirebaseTeamService,
    readonly plans: FirebasePlanService,
    readonly now = () => new Date(),
  ) {}
  private input(
    rawResource: unknown,
    raw: unknown,
    platform: boolean,
    headerCid: string,
  ) {
    const resource = deletionResource(rawResource),
      query = deletionQuerySchema.safeParse(raw ?? {});
    if (!query.success || (!platform && query.data.clinicId !== undefined))
      throw deletionInvalid();
    const root = resource === 'clinics' || resource === 'plans';
    if (platform && !root && !query.data.clinicId)
      throw new BackendError(
        400,
        'CLINIC_SCOPE_REQUIRED',
        'Choose a clinic for these records.',
      );
    const cid = platform
      ? root
        ? ''
        : deletionId(query.data.clinicId)
      : deletionId(headerCid);
    return { resource, cid, query: query.data, platform };
  }
  private async scope(
    reader: Pick<ConditionalTransaction, 'getAll'>,
    actor: FirebaseActor,
    resource: DeletionResource,
    cid: string,
    platform: boolean,
  ) {
    if (platform) {
      if (resource === 'clinics' || resource === 'plans')
        await this.access.requirePlatformOwner(actor, reader);
      else await this.access.platformClinic(reader, actor, cid);
    } else {
      const permission = deletionPermissions[resource];
      if (!permission)
        throw new BackendError(
          403,
          'CLINIC_PERMISSION_REQUIRED',
          'You do not have permission to remove these records.',
        );
      await this.access.clinic(reader, actor, cid, [permission]);
    }
  }
  async list(
    actor: FirebaseActor,
    headerCid: string,
    rawResource: unknown,
    raw: unknown = {},
    platform = false,
  ) {
    const { resource, cid, query } = this.input(
      rawResource,
      raw,
      platform,
      headerCid,
    );
    await this.scope(this.db, actor, resource, cid, platform);
    const collection =
      resource === 'clinics' || resource === 'plans'
        ? this.db.collection(resource)
        : this.db.collection(
            `clinics/${cid}/${resource === 'staff' ? 'members' : resource}`,
          );
    const base = collection.orderBy('id').limit(75);
    let pageQuery: Query = query.after
      ? base.startAfter(query.after.toLowerCase())
      : base;
    const result: DeletionRecord[] = [],
      seen = new Set<string>();
    for (;;) {
      const page = await pageQuery.get();
      if (page.empty) break;
      const rows = await conditionalTransaction(this.db, async (tx) => {
        await this.scope(tx, actor, resource, cid, platform);
        const docs = await tx.getAll(...page.docs.map((doc) => doc.ref));
        const reader = new DeletionReader(this.db, tx, this.now()),
          selected: DeletionRecord[] = [];
        for (const doc of docs) {
          if (!doc.exists) continue;
          const meta = z
            .object({
              id: z.uuid(),
              role: z.string().optional(),
              purgeJobId: z.uuid().optional(),
            })
            .safeParse(doc.data());
          if (
            !meta.success ||
            (resource !== 'staff' && meta.data.id !== doc.id)
          )
            throw deletionDataInvalid();
          if (
            meta.data.purgeJobId ||
            (resource === 'staff' && meta.data.role === 'OWNER')
          )
            continue;
          const loaded = await reader.load(
            resource,
            meta.data.id,
            cid,
            doc.ref,
          );
          if (loaded.record.archived === (query.archived === 'true'))
            selected.push(loaded.record);
        }
        return selected;
      });
      for (const row of rows) {
        if (seen.has(row.id)) throw deletionDataInvalid();
        seen.add(row.id);
        result.push(row);
        if (result.length === 250) break;
      }
      const last = page.docs.at(-1);
      if (result.length === 250 || page.size < 75 || !last) break;
      pageQuery = base.startAfter(last);
    }
    await this.scope(this.db, actor, resource, cid, platform);
    return result;
  }
  async preview(
    actor: FirebaseActor,
    headerCid: string,
    rawResource: unknown,
    rawId: unknown,
    raw: unknown = {},
    platform = false,
  ) {
    const { resource, cid } = this.input(rawResource, raw, platform, headerCid),
      id = deletionId(rawId);
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, resource, cid, platform);
      return new DeletionReader(this.db, tx, this.now()).preview(
        resource,
        id,
        cid,
      );
    });
  }
  async change(
    actor: FirebaseActor,
    headerCid: string,
    rawResource: unknown,
    rawId: unknown,
    restore: boolean,
    raw: unknown = {},
    body: unknown = {},
    platform = false,
  ) {
    if (!z.strictObject({}).safeParse(body ?? {}).success)
      throw deletionInvalid();
    const { resource, cid } = this.input(rawResource, raw, platform, headerCid),
      id = deletionId(rawId);
    await this.preview(actor, headerCid, resource, id, raw, platform);
    if (resource === 'doctors')
      await this.catalog.updateDoctor(
        actor,
        cid,
        id,
        { isActive: restore },
        !restore,
        platform,
      );
    else if (resource === 'services')
      await this.catalog.updateService(
        actor,
        cid,
        id,
        { isActive: restore },
        !restore,
        platform,
      );
    else if (resource === 'staff')
      await this.team.update(
        actor,
        cid,
        id,
        { status: restore ? 'ACTIVE' : 'DISABLED' },
        platform,
      );
    else if (resource === 'plans') {
      if (restore)
        throw deletionBlocked([
          'Archived plan versions remain immutable. Create a new plan version instead.',
        ]);
      await this.plans.archive(actor, id);
    } else
      await conditionalTransaction(this.db, async (tx) => {
        await this.scope(tx, actor, resource, cid, platform);
        const reader = new DeletionReader(this.db, tx, this.now()),
          current = await reader.preview(resource, id, cid);
        if (!restore && (current.relatedRecords.activeAppointments ?? 0) > 0)
          throw deletionBlocked([
            'Cancel or complete active appointments before deleting this record.',
          ]);
        if (!restore && (current.relatedRecords.pendingMessages ?? 0) > 0)
          throw deletionBlocked([
            'Wait for unfinished outbound messages before deleting this record.',
          ]);
        const actualCid = resource === 'clinics' ? id : cid,
          at = this.now().toISOString();
        tx.update(
          this.db.doc(
            resource === 'clinics'
              ? 'clinics/' + id
              : `clinics/${cid}/patients/${id}`,
          ),
          {
            deletedAt: restore ? null : at,
            updatedAt: at,
            ...(resource === 'clinics' ? { status: 'INACTIVE' } : {}),
          },
        );
        tx.update(this.db.doc('clinics/' + actualCid), {
          _deletionFence: randomUUID(),
        });
        tx.create(
          this.db.doc(`clinics/${actualCid}/auditLogs/${randomUUID()}`),
          {
            clinicId: actualCid,
            actorType: 'USER',
            actorUserId: actor.user.id,
            action:
              resource.toUpperCase() +
              '_' +
              (restore ? 'RESTORED' : 'SOFT_DELETED'),
            entityType: resource.toUpperCase(),
            entityId: id,
            before: { archived: current.archived },
            after: { operation: restore ? 'RESTORED' : 'SOFT_DELETED' },
            createdAt: at,
          },
        );
      });
    return deletionResultSchema.parse({
      id,
      resource,
      operation: restore ? 'restore' : 'archive',
    });
  }
}

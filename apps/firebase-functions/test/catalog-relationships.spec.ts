import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  effectiveCatalogEdges,
  nativeDoctorSchema,
  nativeServiceSchema,
  type CatalogEdge,
} from '../src/catalog/catalog-records.js';

describe('revisioned catalog relationship equivalence', () => {
  it('matches ordinary edge delete-and-replace semantics through 300 alternating endpoint edits', () => {
    const clinicId = randomUUID(),
      at = new Date().toISOString();
    const doctors = new Map(
      Array.from({ length: 4 }, () => {
        const id = randomUUID();
        return [
          id,
          nativeDoctorSchema.parse({
            id,
            clinicId,
            name: 'Synthetic doctor',
            bookingMode: 'TIME_SLOT',
            specialization: null,
            specializationId: null,
            specializationCustom: null,
            scheduleMode: 'INHERIT_CLINIC',
            consultationFeeMinor: 0,
            defaultSlotDurationMinutes: 30,
            bookingHorizonDays: null,
            leadTimeMinutes: null,
            isActive: true,
            userId: null,
            deletedAt: null,
            createdAt: at,
            updatedAt: at,
          }),
        ] as const;
      }),
    );
    const services = new Map(
      Array.from({ length: 3 }, () => {
        const id = randomUUID();
        return [
          id,
          nativeServiceSchema.parse({
            id,
            clinicId,
            name: 'Synthetic service',
            description: null,
            durationMinutes: 30,
            feeMinor: null,
            isActive: true,
            deletedAt: null,
            createdAt: at,
            updatedAt: at,
          }),
        ] as const;
      }),
    );
    const reference = new Map<string, CatalogEdge>();
    let seed = 314159;
    const next = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed;
    };
    for (let revision = 1; revision <= 300; revision++) {
      const doctorSide = next() % 2 === 0;
      const endpoints = [...(doctorSide ? doctors.keys() : services.keys())];
      const endpoint = endpoints[next() % endpoints.length];
      if (!endpoint) throw new Error('TEST_ENDPOINT_MISSING');
      const counterparts = [
        ...(doctorSide ? services.keys() : doctors.keys()),
      ].filter(() => next() % 3 !== 0);
      const assignmentEdges = counterparts.map((counterpartId) => ({
        counterpartId,
        feeOverrideMinor: next() % 100,
        durationOverrideMinutes: null,
      }));
      for (const [key, edge] of reference)
        if ((doctorSide ? edge.doctorId : edge.serviceId) === endpoint)
          reference.delete(key);
      for (const edge of assignmentEdges) {
        const row = {
          doctorId: doctorSide ? endpoint : edge.counterpartId,
          serviceId: doctorSide ? edge.counterpartId : endpoint,
          feeOverrideMinor: edge.feeOverrideMinor,
          durationOverrideMinutes: null,
        };
        reference.set(JSON.stringify([row.doctorId, row.serviceId]), row);
      }
      if (doctorSide) {
        const row = doctors.get(endpoint);
        if (!row) throw new Error('TEST_ENDPOINT_MISSING');
        doctors.set(endpoint, {
          ...row,
          assignmentRevision: revision,
          assignmentEdges,
        });
      } else {
        const row = services.get(endpoint);
        if (!row) throw new Error('TEST_ENDPOINT_MISSING');
        services.set(endpoint, {
          ...row,
          assignmentRevision: revision,
          assignmentEdges,
        });
      }
      const order = (a: CatalogEdge, b: CatalogEdge) =>
        a.doctorId.localeCompare(b.doctorId) ||
        a.serviceId.localeCompare(b.serviceId);
      expect(effectiveCatalogEdges(doctors, services).sort(order)).toEqual(
        [...reference.values()].sort(order),
      );
    }
  });
});

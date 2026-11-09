import { z } from 'zod';
import {
  doctorSchema,
  serviceSchema,
  weeklyScheduleRangeSchema,
  scheduleBreakSchema,
  scheduleExceptionSchema,
  specializationsSchema,
} from '@clinic/contracts';

export const assignmentEdgeSchema = z.object({
  counterpartId: z.uuid(),
  feeOverrideMinor: z.number().int().min(0).max(100_000_000).nullable(),
  durationOverrideMinutes: z.number().int().min(5).max(480).nullable(),
});
const assignmentFields = {
  assignmentRevision: z
    .number()
    .int()
    .nonnegative()
    .max(Number.MAX_SAFE_INTEGER)
    .default(0),
  assignmentEdges: z
    .array(assignmentEdgeSchema)
    .max(500)
    .refine(
      (rows) =>
        new Set(rows.map((row) => row.counterpartId)).size === rows.length,
    )
    .default([]),
  clinicId: z.uuid(),
  deletedAt: z.iso.datetime().nullable(),
};
export const nativeDoctorSchema = doctorSchema
  .omit({
    currency: true,
    services: true,
    weeklyScheduleCount: true,
    bookingReady: true,
    setupIssues: true,
  })
  .extend({
    ...assignmentFields,
    userId: z.uuid().nullable(),
    weeklySchedules: z.array(weeklyScheduleRangeSchema).max(56).default([]),
    breaks: z.array(scheduleBreakSchema).max(56).default([]),
  });
export const nativeServiceSchema = serviceSchema
  .omit({ currency: true, bookingReady: true, doctors: true })
  .extend(assignmentFields);
export const nativeExceptionSchema = scheduleExceptionSchema.extend({
  clinicId: z.uuid(),
  doctorId: z.uuid(),
});
export const specializationDirectorySchema = z.object({
  items: specializationsSchema,
});
export type NativeDoctor = z.infer<typeof nativeDoctorSchema>;
export type NativeService = z.infer<typeof nativeServiceSchema>;
export type NativeException = z.infer<typeof nativeExceptionSchema>;
export type AssignmentEdge = z.infer<typeof assignmentEdgeSchema>;

export interface CatalogEdge extends Omit<AssignmentEdge, 'counterpartId'> {
  doctorId: string;
  serviceId: string;
}
/** Newer complete endpoint replacement wins for a pair, including its absence. */
export function effectiveCatalogEdges(
  doctors: ReadonlyMap<string, NativeDoctor>,
  services: ReadonlyMap<string, NativeService>,
): CatalogEdge[] {
  const result: CatalogEdge[] = [];
  for (const doctor of doctors.values()) {
    if (doctor.deletedAt !== null) continue;
    for (const edge of doctor.assignmentEdges) {
      const service = services.get(edge.counterpartId);
      if (
        service?.deletedAt === null &&
        doctor.assignmentRevision >= service.assignmentRevision
      )
        result.push({
          doctorId: doctor.id,
          serviceId: service.id,
          feeOverrideMinor: edge.feeOverrideMinor,
          durationOverrideMinutes: edge.durationOverrideMinutes,
        });
    }
  }
  for (const service of services.values()) {
    if (service.deletedAt !== null) continue;
    for (const edge of service.assignmentEdges) {
      const doctor = doctors.get(edge.counterpartId);
      if (
        doctor?.deletedAt === null &&
        service.assignmentRevision > doctor.assignmentRevision
      )
        result.push({
          doctorId: doctor.id,
          serviceId: service.id,
          feeOverrideMinor: edge.feeOverrideMinor,
          durationOverrideMinutes: edge.durationOverrideMinutes,
        });
    }
  }
  return result;
}

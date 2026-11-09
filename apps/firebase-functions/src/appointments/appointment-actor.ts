import type { FirebaseActor } from '../identity/access.service.js';

/** Patient provenance is constructed only after current workflow or portal authorization. */
export type NativePatientAppointmentActor = {
  actorType: 'PATIENT';
  clinicId: string;
  patientId: string;
} & (
  | { sourceAutomationJobId: string; sourcePortalSessionId?: never }
  | { sourcePortalSessionId: string; sourceAutomationJobId?: never }
);
export type NativeAppointmentActor =
  FirebaseActor | NativePatientAppointmentActor;
export const isPatientAppointmentActor = (
  actor: NativeAppointmentActor,
): actor is NativePatientAppointmentActor => 'actorType' in actor;
export const appointmentActorFields = (actor: NativeAppointmentActor) =>
  isPatientAppointmentActor(actor)
    ? { actorType: 'PATIENT' as const, actorUserId: null }
    : { actorType: 'USER' as const, actorUserId: actor.user.id };
export const appointmentActorMetadata = (actor: NativeAppointmentActor) =>
  isPatientAppointmentActor(actor)
    ? {
        patientId: actor.patientId,
        ...(actor.sourcePortalSessionId !== undefined
          ? { sourcePortalSessionId: actor.sourcePortalSessionId }
          : { sourceAutomationJobId: actor.sourceAutomationJobId }),
      }
    : {};
export interface ExpectedAppointmentTerms {
  currency: string;
  durationMinutes: number;
  feeMinor: number;
}

import type { ClinicPermission, PlanFeatureKey } from '@clinic/contracts';

/** Presentation checks only; API guards remain authoritative on every request. */
export function clinicAccess(
  permissions: readonly ClinicPermission[],
  features: readonly PlanFeatureKey[],
) {
  const allowed = (permission: ClinicPermission, feature: PlanFeatureKey) =>
    permissions.includes(permission) && features.includes(feature);
  const doctors = allowed('DOCTOR_READ', 'doctor_availability');
  const services = allowed('SERVICE_READ', 'services');
  const patients = allowed('PATIENT_READ', 'patients');
  const schedule = allowed('SCHEDULE_READ', 'doctor_availability');
  const appointmentsWrite = allowed('APPOINTMENT_WRITE', 'appointments');
  const queueRead = allowed('TOKEN_QUEUE_READ', 'token_queue');
  const queueWrite = allowed('TOKEN_QUEUE_WRITE', 'token_queue');
  return {
    doctors,
    services,
    servicesWrite: allowed('SERVICE_WRITE', 'services'),
    patients,
    schedule,
    scheduleWrite: allowed('SCHEDULE_WRITE', 'doctor_availability'),
    appointmentsWrite,
    book: appointmentsWrite && doctors && services && patients && schedule,
    patientWrite: allowed('PATIENT_WRITE', 'patients'),
    conversationRead: allowed('CONVERSATION_READ', 'whatsapp'),
    conversationWrite: allowed('CONVERSATION_WRITE', 'whatsapp'),
    queueRead,
    queueWrite,
  };
}

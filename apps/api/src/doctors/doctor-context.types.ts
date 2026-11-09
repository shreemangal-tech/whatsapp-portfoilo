import type { ClinicContextRequest } from '../tenancy/clinic-context.types.js';

export interface DoctorContext {
  doctorId: string;
}

export interface DoctorContextRequest extends ClinicContextRequest {
  doctorContext?: DoctorContext;
}

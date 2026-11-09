export interface DoctorAccess {
  clinicId: string;
  token: string;
}

export type DoctorTab =
  'overview' | 'working-hours' | 'services' | 'date-exceptions' | 'advanced';

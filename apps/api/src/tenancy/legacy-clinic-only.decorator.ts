import { SetMetadata } from '@nestjs/common';

export const LEGACY_CLINIC_ONLY = Symbol('LEGACY_CLINIC_ONLY');
export const LegacyClinicOnly = () => SetMetadata(LEGACY_CLINIC_ONLY, true);

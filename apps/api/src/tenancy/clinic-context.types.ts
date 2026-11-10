import type { ClinicPermission, ClinicRole } from '@clinic/contracts';

import type { AuthenticatedRequest } from '../auth/current-user.decorator.js';

export interface ClinicContext {
  clinicId: string;
  portfolioActive?: boolean;
  readOnlySupport?: boolean;
  portfolioWorkspace?: boolean;
  membershipId: string;
  permissions: ClinicPermission[];
  role: ClinicRole;
  timezone: string;
  currency: string;
}

export interface ClinicContextRequest extends AuthenticatedRequest {
  clinicContext?: ClinicContext;
}

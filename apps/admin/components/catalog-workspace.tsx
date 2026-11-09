'use client';

import { DoctorsWorkspace } from './doctors-workspace';
import { ServicesWorkspace } from './services-workspace';

interface Access {
  clinicId: string;
  token: string;
}

export function CatalogWorkspace({
  access,
  canManage,
  canReadDoctors = true,
  clinicCurrency,
  clinicTimezone,
  onDirtyChange,
  onUnauthorized,
  view,
}: {
  access: Access;
  canManage: boolean;
  canReadDoctors?: boolean;
  clinicCurrency: string;
  clinicTimezone: string;
  onDirtyChange?: (dirty: boolean) => void;
  onUnauthorized: () => void;
  view: 'Doctors' | 'Services';
}) {
  if (view === 'Doctors') {
    return (
      <DoctorsWorkspace
        access={access}
        canManage={canManage}
        clinicTimezone={clinicTimezone}
        onUnauthorized={onUnauthorized}
      />
    );
  }

  return (
    <ServicesWorkspace
      canReadDoctors={canReadDoctors}
      access={access}
      canManage={canManage}
      clinicCurrency={clinicCurrency}
      {...(onDirtyChange === undefined ? {} : { onDirtyChange })}
      onUnauthorized={onUnauthorized}
    />
  );
}

import type {
  ClinicProfile,
  Doctor,
  Service,
  TeamMember,
  WhatsappConnection,
} from '@clinic/contracts';

export interface SetupReadiness {
  clinicDetails: boolean;
  clinicHours: boolean;
  services: boolean;
  doctors: boolean;
  whatsapp: boolean;
  staff: boolean;
}

export function setupReadiness({
  connection,
  doctors,
  profile,
  services,
  team,
}: {
  connection: WhatsappConnection | null;
  doctors: Doctor[];
  profile: ClinicProfile;
  services: Service[];
  team: TeamMember[];
}): SetupReadiness {
  const activeServiceIds = new Set(
    services.filter(({ isActive }) => isActive).map(({ id }) => id),
  );

  return {
    clinicDetails:
      profile.name.trim() !== '' &&
      profile.timezone.trim() !== '' &&
      profile.currency.trim() !== '' &&
      (profile.phone?.trim().length ?? 0) > 0 &&
      (profile.addressLine1?.trim().length ?? 0) > 0,
    clinicHours: profile.openingHours.length > 0,
    services: activeServiceIds.size > 0,
    doctors: doctors.some(
      (doctor) =>
        doctor.isActive &&
        doctor.bookingReady &&
        doctor.services.some(({ id }) => activeServiceIds.has(id)),
    ),
    whatsapp: connection?.ready === true,
    staff: team.some(
      ({ role, status }) => role !== 'OWNER' && status === 'ACTIVE',
    ),
  };
}

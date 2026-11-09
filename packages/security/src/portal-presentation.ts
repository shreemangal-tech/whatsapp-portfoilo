export function portalClinicAddress(clinic: {
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  country: string | null;
  postalCode: string | null;
  state: string | null;
}): string | null {
  const address = [
    clinic.addressLine1,
    clinic.addressLine2,
    clinic.city,
    clinic.state,
    clinic.postalCode,
    clinic.country,
  ]
    .filter((value): value is string => value !== null && value.trim() !== '')
    .join(', ');
  return address === '' ? null : address;
}
export function maskPortalPatientName(name: string | null): string | null {
  if (name === null || name.trim() === '') return null;
  const parts = name.trim().split(/\s+/),
    first = parts[0] ?? '',
    last = parts.at(-1);
  return parts.length > 1 && last !== undefined
    ? `${first} ${last.slice(0, 1)}.`
    : first;
}
export function maskPortalWhatsapp(value: string): string {
  const digits = value.replace(/\D/g, '');
  return `••••••${digits.slice(-4).padStart(4, '•')}`;
}

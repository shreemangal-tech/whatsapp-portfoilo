import type { PatientPortalAppointment } from '@clinic/contracts';

export function portalTokenFromHash(hash: string): string | null {
  const parameters = new URLSearchParams(hash.replace(/^#/, ''));
  const token = parameters.get('p');
  return token === null || token.trim() === '' ? null : token;
}

export function portalDateLabel(localDate: string): string {
  const [year, month, day] = localDate.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined) {
    return localDate;
  }
  return new Intl.DateTimeFormat('en', {
    dateStyle: 'full',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day, 12)));
}

export function portalFeeLabel(
  service: PatientPortalAppointment['appointment']['service'],
): string | null {
  if (service?.feeMinor === null || service === null) return null;
  return new Intl.NumberFormat('en', {
    currency: service.currency,
    currencyDisplay: 'narrowSymbol',
    maximumFractionDigits: service.feeMinor % 100 === 0 ? 0 : 2,
    minimumFractionDigits: service.feeMinor % 100 === 0 ? 0 : 2,
    style: 'currency',
  }).format(service.feeMinor / 100);
}

export function directionsUrl(
  clinic: PatientPortalAppointment['appointment']['clinic'],
): string | null {
  const destination =
    clinic.latitude !== null && clinic.longitude !== null
      ? `${clinic.latitude.toString()},${clinic.longitude.toString()}`
      : clinic.address;
  return destination === null
    ? null
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(destination)}`;
}

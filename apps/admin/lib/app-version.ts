// Only the non-secret build revision is deliberately exposed to the browser.
// NEXT_PUBLIC_* values are frozen when the Admin Docker image is built.
export function formatAppRelease(value: string | undefined): string | null {
  if (value === undefined || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value)) {
    return null;
  }
  return value;
}

export const runningAppRelease = formatAppRelease(
  process.env.NEXT_PUBLIC_APP_RELEASE,
);

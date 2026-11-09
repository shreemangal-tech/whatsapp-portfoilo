import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import console from 'node:console';

// USD reference rates; explicit planning inputs, not measured production usage.
const positive = (n) => Math.max(0, n);
const scenarios = [0.2, 10, 50, 100].map((clinics) => {
  const reads = clinics * 332_240;
  const writes = clinics * 103_600;
  const calls = clinics * 35_000;
  const storageGiB = clinics * 0.3;
  const lineItems = {
    firestoreReads: (positive(reads - 50_000 * 30) / 100_000) * 0.03,
    firestoreWrites: (positive(writes - 20_000 * 30) / 100_000) * 0.09,
    firestoreDeletes:
      (positive(clinics * 5_000 - 20_000 * 30) / 100_000) * 0.01,
    databaseStorage: positive(storageGiB - 1) * 0.15,
    sevenBackupCopies: storageGiB * 7 * 0.03,
    pitr: storageGiB * 0.15,
    functionsCpu: positive(calls * 0.25 - 180_000) * 0.000024,
    functionsMemory: positive(calls * 0.25 * 0.5 - 360_000) * 0.0000025,
    functionsRequests: (positive(calls - 2_000_000) / 1_000_000) * 0.4,
    cloudTasks: (positive(clinics * 24_000 - 1_000_000) / 1_000_000) * 0.4,
    scheduler: 0, // Three shared jobs; assumes billing-account allowance available.
    hosting: positive(clinics * 1.5 - 10) * 0.15,
    apiBandwidthAllowance: clinics * 0.12, // Conservative planning provision, SKU not selected.
    logging: positive(clinics * 0.3 - 50) * 0.5,
    secretVersions: (8 - 6) * 0.06,
    secretAccess: (positive(clinics * 3_000 - 10_000) / 10_000) * 0.03,
    artifacts: 0.15,
    storageAssets: clinics * 0.05,
  };
  const subtotal = Object.values(lineItems).reduce((sum, n) => sum + n, 0);
  return {
    label: clinics < 1 ? 'internal testing' : `${clinics} clinics`,
    clinics,
    reads,
    writes,
    calls,
    storageGiB,
    lineItems: Object.fromEntries(
      Object.entries(lineItems).map(([name, n]) => [
        name,
        Number(n.toFixed(2)),
      ]),
    ),
    nativeReferenceSubtotal: Number(subtotal.toFixed(2)),
    nativeBudgetRange: [
      Math.ceil(subtotal * 1.3),
      Math.ceil(subtotal * 2 + 10),
    ],
    managedSqlBudgetRange:
      clinics < 1
        ? [15, 35]
        : clinics <= 10
          ? [65, 130]
          : clinics <= 50
            ? [120, 240]
            : [200, 400],
    vpsBudgetRange:
      clinics < 1
        ? [12, 30]
        : clinics <= 10
          ? [20, 50]
          : clinics <= 50
            ? [40, 100]
            : [70, 170],
  };
});
await writeFile(
  resolve(import.meta.dirname, '../../docs/firebase/S01_COST_MODEL.json'),
  JSON.stringify(
    {
      currency: 'USD',
      referenceRateRegion:
        'published default regional rates; India SKU confirmation required',
      monthDays: 30,
      bookingDays: 26,
      appointmentsPerClinicBookingDay: 40,
      monthlyMessagesPerClinic: 12_480,
      monthlyBookingCountPerClinic: 1040,
      caveats: [
        'daily quota cannot be pooled across days',
        'assumes uniform daily operations',
        'listener/reconnect and security-rule reads included in workload allowance, require staging metering',
        'no min instances',
        'shared free allowances not exhausted by other projects',
        'Meta, taxes, domain, labor and additional staging projects excluded',
        'SQL and VPS ranges are sizing allowances, not provider quotations',
      ],
      scenarios,
    },
    null,
    2,
  ) + '\n',
);
console.log(
  JSON.stringify(
    scenarios.map(
      ({
        label,
        nativeReferenceSubtotal,
        nativeBudgetRange,
        managedSqlBudgetRange,
        vpsBudgetRange,
      }) => ({
        label,
        nativeReferenceSubtotal,
        nativeBudgetRange,
        managedSqlBudgetRange,
        vpsBudgetRange,
      }),
    ),
    null,
    2,
  ),
);

import type {
  DashboardConversationHandling,
  OwnerDashboardOverview,
} from '@clinic/contracts';

export interface OwnerSetupItem {
  id: keyof OwnerDashboardOverview['setup'];
  label: string;
  ready: boolean;
}

const ownerSetupLabels: Record<keyof OwnerDashboardOverview['setup'], string> =
  {
    clinicDetails: 'Clinic details',
    clinicHours: 'Clinic hours',
    services: 'Services',
    doctors: 'Doctors',
    whatsapp: 'WhatsApp',
    staff: 'Staff access',
  };

export function ownerSetupItems(
  overview: OwnerDashboardOverview,
): OwnerSetupItem[] {
  return (
    Object.keys(ownerSetupLabels) as (keyof OwnerDashboardOverview['setup'])[]
  ).map((id) => ({
    id,
    label: ownerSetupLabels[id],
    ready: overview.setup[id],
  }));
}

export function ownerSetupSummary(overview: OwnerDashboardOverview): {
  completed: number;
  total: number;
  next: OwnerSetupItem | null;
} {
  const items = ownerSetupItems(overview);
  return {
    completed: items.filter(({ ready }) => ready).length,
    total: items.length,
    next: items.find(({ ready }) => !ready) ?? null,
  };
}

export function conversationHandlingLabel(
  handling: DashboardConversationHandling,
): string {
  if (handling === 'NEEDS_STAFF') return 'Needs staff';
  if (handling === 'STAFF_HANDLING') return 'Staff handling';
  return 'Bot active';
}

export function ownerWhatsappLabel(overview: OwnerDashboardOverview): string {
  if (overview.whatsapp.ready) return 'Connected';
  if (!overview.whatsapp.configured) return 'Not connected';
  if (overview.whatsapp.status === 'PENDING') return 'Setup in progress';
  return 'Needs attention';
}

export function ownerMessageReadinessLabel(
  overview: OwnerDashboardOverview,
): string {
  if (overview.messages.reminderReady && overview.messages.staffFollowUpReady) {
    return 'Patient messages ready';
  }
  if (overview.messages.reminderReady || overview.messages.staffFollowUpReady) {
    return '1 message setup item remaining';
  }
  return 'Message setup needs attention';
}

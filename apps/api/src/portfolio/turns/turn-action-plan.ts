import type { Analysis } from './analysis-contract.js';

type Segment = Analysis['segments'][number];
export interface ActionResourceReferences {
  memoryTargets?: ReadonlyMap<
    string,
    { field: string; inquiryId: string | null }
  >;
  slotIntervals?: ReadonlyMap<string, { startsAt: number; endsAt: number }>;
}

/** Stable DAG traversal. Invalid dependencies never become executable nodes. */
export function orderDependencyGraph(
  nodes: readonly { id: string; dependsOn: readonly string[] }[],
) {
  const counts = new Map<string, number>();
  for (const node of nodes) counts.set(node.id, (counts.get(node.id) ?? 0) + 1);
  const rejected = new Set(
    nodes
      .filter(
        (node) =>
          counts.get(node.id) !== 1 ||
          node.dependsOn.includes(node.id) ||
          new Set(node.dependsOn).size !== node.dependsOn.length ||
          node.dependsOn.some((id) => !counts.has(id)),
      )
      .map(({ id }) => id),
  );
  const ordered: string[] = [];
  const remaining = new Map(
    nodes.filter(({ id }) => !rejected.has(id)).map((node) => [node.id, node]),
  );
  while (remaining.size) {
    let progress = false;
    for (const [id, node] of remaining) {
      if (node.dependsOn.some((dependency) => rejected.has(dependency))) {
        rejected.add(id);
        remaining.delete(id);
        progress = true;
      } else if (
        node.dependsOn.every((dependency) => ordered.includes(dependency))
      ) {
        ordered.push(id);
        remaining.delete(id);
        progress = true;
      }
    }
    if (!progress) {
      for (const id of remaining.keys()) rejected.add(id);
      break;
    }
  }
  return { ordered, rejected };
}

const booking = new Set([
  'START_BOOKING',
  'CONFIRM_BOOKING',
  'CANCEL_BOOKING',
  'RESCHEDULE_BOOKING',
]);
const mutation = (segment: Segment) =>
  !['NO_ACTION', 'READ_AVAILABILITY'].includes(segment.action.capability);
const allocation = (segment: Segment) =>
  segment.action.capability === 'CONFIRM_BOOKING' ||
  segment.action.capability === 'RESCHEDULE_BOOKING';
function phase(segment: Segment) {
  return segment.action.capability === 'NO_ACTION'
    ? 0
    : segment.action.capability === 'READ_AVAILABILITY'
      ? 3
      : booking.has(segment.action.capability)
        ? 2
        : 1;
}
function memoryField(segment: Segment, refs: ActionResourceReferences) {
  const action = segment.action;
  if (action.capability === 'RECORD_MEMORY')
    return JSON.stringify([
      action.input.inquiryRef ?? action.input.objectiveSegmentRef ?? null,
      action.input.field,
    ]);
  if (
    action.capability === 'CORRECT_MEMORY' ||
    action.capability === 'ERASE_MEMORY'
  ) {
    const target = refs.memoryTargets?.get(action.input.factRef);
    return target ? JSON.stringify([target.inquiryId, target.field]) : null;
  }
  return undefined;
}
function targets(segment: Segment) {
  const action = segment.action;
  switch (action.capability) {
    case 'CONFIRM_BOOKING':
      return ['slot:' + action.input.slotRef];
    case 'RESCHEDULE_BOOKING':
      return [
        'meeting:' + action.input.meetingRef,
        'slot:' + action.input.slotRef,
      ];
    case 'CANCEL_BOOKING':
      return ['meeting:' + action.input.meetingRef];
    case 'START_BOOKING':
      return ['booking-workflow'];
    case 'CREATE_INQUIRY':
      return ['objective-source:' + action.input.sourceSpanId];
    case 'UPDATE_INQUIRY':
      // Appending separate evidence to one objective is valid. The actual
      // idempotency resource is source assignment, not the objective title/ID.
      return ['objective-source:' + action.input.sourceSpanId];
    case 'CORRECT_MEMORY':
    case 'ERASE_MEMORY':
      return ['fact:' + action.input.factRef];
    case 'REQUEST_OWNER':
      return ['owner-request'];
    default:
      return [];
  }
}

/** Derived entirely from typed operation references and current scoped data.
 * No business intents, keyword routing, execution receipt or reply wording.
 */
export function planTurnActions(
  segments: readonly Segment[],
  refs: ActionResourceReferences = {},
) {
  const rejected = new Set<string>();
  const mutations = segments.filter(mutation);
  for (let i = 0; i < mutations.length; i++) {
    const left = mutations[i];
    if (!left) continue;
    for (const right of mutations.slice(i + 1)) {
      const a = left.action,
        b = right.action;
      const af = memoryField(left, refs),
        bf = memoryField(right, refs);
      const memoryA =
        af !== undefined || a.capability === 'ERASE_CONTACT_MEMORY';
      const memoryB =
        bf !== undefined || b.capability === 'ERASE_CONTACT_MEMORY';
      let conflict = targets(left).some((target) =>
        targets(right).includes(target),
      );
      if (
        (a.capability === 'ERASE_CONTACT_MEMORY' &&
          phase(right) === 1 &&
          b.capability !== 'REQUEST_OWNER') ||
        (b.capability === 'ERASE_CONTACT_MEMORY' &&
          phase(left) === 1 &&
          a.capability !== 'REQUEST_OWNER')
      )
        conflict = true;
      if (memoryA && memoryB) {
        if (
          a.capability === 'ERASE_CONTACT_MEMORY' ||
          b.capability === 'ERASE_CONTACT_MEMORY' ||
          af === null ||
          bf === null
        )
          conflict = true;
        else if (af === bf) {
          // Requirements are additive; singleton fields cannot have competing
          // writes in one plan. Explicit correction still targets an exact fact.
          conflict ||= !(
            a.capability === 'RECORD_MEMORY' &&
            b.capability === 'RECORD_MEMORY' &&
            a.input.field === 'requirement' &&
            b.input.field === 'requirement' &&
            a.input.quote !== b.input.quote
          );
        }
      }
      if (
        allocation(left) &&
        allocation(right) &&
        'slotRef' in a.input &&
        'slotRef' in b.input
      ) {
        const first = refs.slotIntervals?.get(a.input.slotRef),
          second = refs.slotIntervals?.get(b.input.slotRef);
        if (
          !first ||
          !second ||
          !Number.isFinite(first.startsAt) ||
          !Number.isFinite(first.endsAt) ||
          !Number.isFinite(second.startsAt) ||
          !Number.isFinite(second.endsAt) ||
          first.startsAt >= first.endsAt ||
          second.startsAt >= second.endsAt ||
          (first.startsAt < second.endsAt && second.startsAt < first.endsAt)
        )
          conflict = true;
      }
      if (
        booking.has(a.capability) &&
        booking.has(b.capability) &&
        (a.capability === 'START_BOOKING' || b.capability === 'START_BOOKING')
      )
        conflict = true;
      if (conflict) {
        rejected.add(left.id);
        rejected.add(right.id);
      }
    }
  }
  const candidates = segments.filter(({ id }) => !rejected.has(id));
  const nodes = candidates.map((segment) => {
    const dependencies = new Set(
      candidates
        .filter((other) => phase(other) > 0 && phase(other) < phase(segment))
        .map(({ id }) => id),
    );
    const action = segment.action;
    if (
      action.capability === 'RECORD_MEMORY' &&
      action.input.objectiveSegmentRef !== undefined
    )
      dependencies.add(action.input.objectiveSegmentRef);
    // Release existing appointments before independent allocations in the same
    // booking transaction. A reschedule remains the existing atomic capability.
    if (allocation(segment))
      for (const other of candidates)
        if (other.action.capability === 'CANCEL_BOOKING')
          dependencies.add(other.id);
    return { id: segment.id, dependsOn: [...dependencies] };
  });
  const graph = orderDependencyGraph(nodes);
  for (const id of graph.rejected) rejected.add(id);
  return {
    ordered: graph.ordered.flatMap((id) =>
      candidates.filter((segment) => segment.id === id),
    ),
    rejected,
    dependencies: nodes,
  };
}

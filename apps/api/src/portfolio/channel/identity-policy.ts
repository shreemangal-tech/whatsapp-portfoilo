/** Provider-neutral P2 identity resolution; no assumed Meta wire field names.
 * Scope must come from a verified provider/account mapping, never user text.
 * Retired identifiers remain reserved for conflict detection, not routing.
 */
export type IdentityKind = 'PHONE' | 'BSUID';
export interface ScopedAlias {
  kind: IdentityKind;
  value: string;
  clinicId: string;
  providerScope: string;
  contactId: string;
  state: 'CURRENT' | 'RETIRED' | 'CONFLICT';
}
export interface VerifiedIdentity {
  clinicId: string;
  providerScope: string;
  identifiers: readonly { kind: IdentityKind; value: string }[];
}
export type IdentityResolution =
  | { kind: 'MATCH'; contactId: string }
  | { kind: 'UNLINKED' }
  | {
      kind: 'REVIEW';
      reason: 'COLLISION' | 'RETIRED_OR_CONFLICT' | 'INVALID_IDENTITY';
    };

function validIdentifier(kind: string, value: string): boolean {
  // BSUID is opaque; no guessed country prefix or numerical transformation.
  if (kind === 'BSUID')
    return (
      value.length > 0 &&
      value.length <= 255 &&
      value === value.trim() &&
      !/[\p{Cc}\p{Cf}\s]/u.test(value)
    );
  return kind === 'PHONE' && /^\+[1-9]\d{6,14}$/.test(value);
}

export function resolveVerifiedIdentity(
  identity: VerifiedIdentity,
  aliases: readonly ScopedAlias[],
): IdentityResolution {
  if (
    !identity.clinicId ||
    !identity.providerScope ||
    !identity.identifiers.length ||
    new Set(identity.identifiers.map(({ kind }) => kind)).size !==
      identity.identifiers.length ||
    identity.identifiers.some(
      ({ kind, value }) => !validIdentifier(kind, value),
    )
  )
    return { kind: 'REVIEW', reason: 'INVALID_IDENTITY' };
  const matched = aliases.filter(
    (alias) =>
      alias.clinicId === identity.clinicId &&
      alias.providerScope === identity.providerScope &&
      identity.identifiers.some(
        ({ kind, value }) => kind === alias.kind && value === alias.value,
      ),
  );
  if (matched.some(({ state }) => state !== 'CURRENT'))
    return { kind: 'REVIEW', reason: 'RETIRED_OR_CONFLICT' };
  const contacts = new Set(matched.map(({ contactId }) => contactId));
  if (contacts.size > 1) return { kind: 'REVIEW', reason: 'COLLISION' };
  const contactId = [...contacts][0];
  if (!contactId) return { kind: 'UNLINKED' };
  // A previously unseen stable ID paired only with a familiar phone might
  // represent a recycled number. Require independently verified linkage.
  const stable = identity.identifiers.find(({ kind }) => kind === 'BSUID');
  if (stable && !matched.some(({ kind }) => kind === 'BSUID'))
    return { kind: 'REVIEW', reason: 'COLLISION' };
  return { kind: 'MATCH', contactId };
}

/** A proposed alias rotation is never authorized by a matching name/phone. */
export function canStageVerifiedRotation(
  current: ScopedAlias,
  next: ScopedAlias,
  verifiedProviderChangeEvent: boolean,
  allAliases: readonly ScopedAlias[],
): boolean {
  if (
    !verifiedProviderChangeEvent ||
    current.state !== 'CURRENT' ||
    next.state !== 'CURRENT' ||
    current.contactId !== next.contactId ||
    current.clinicId !== next.clinicId ||
    current.providerScope !== next.providerScope ||
    current.kind !== next.kind ||
    current.value === next.value ||
    !validIdentifier(current.kind, current.value) ||
    !validIdentifier(next.kind, next.value)
  )
    return false;
  if (
    !allAliases.some(
      (alias) =>
        alias.clinicId === current.clinicId &&
        alias.providerScope === current.providerScope &&
        alias.kind === current.kind &&
        alias.value === current.value &&
        alias.contactId === current.contactId &&
        alias.state === 'CURRENT',
    )
  )
    return false;
  // Retired aliases cannot be recycled automatically, even for the same contact.
  return !allAliases.some(
    (alias) =>
      alias.clinicId === next.clinicId &&
      alias.providerScope === next.providerScope &&
      alias.kind === next.kind &&
      alias.value === next.value,
  );
}

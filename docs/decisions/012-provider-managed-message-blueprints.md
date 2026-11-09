# ADR-012: Provider-managed patient-message blueprints

## Status

Accepted for deterministic V1.

## Context

Clinic owners and staff understand appointment policy, but they should not need to understand Meta template names, placeholder ordering, example values, categories, or approval rules. Free-form authoring in clinic or provider onboarding also creates avoidable configuration errors and can expose one clinic's technical catalog in another workflow.

## Decision

Maintain a global, versioned patient-message blueprint catalog in PostgreSQL. Each blueprint contains the provider format, language, deterministic parameter mapping, fictional review examples, and one operational purpose.

The Platform Owner selects a friendly ready-made option for a clinic. The backend derives the selected clinic's WABA, submits the blueprint to Meta, and links the resulting tenant-owned `MessageTemplate` to that blueprint. Clinic users see only reminder preferences and capability booleans. Raw Meta catalog synchronization remains an internal service concern.

Catalog changes are delivered through reviewed migrations or a future dedicated provider-catalog release process, never through clinic-facing free-form fields.

## Consequences

- Clinic owners, admins, and receptionists never write WhatsApp templates.
- The Platform Owner chooses and assigns an option but does not need to understand placeholders.
- Formats and mappings are database-backed and can be versioned without hardcoding clinic or patient data.
- Every assignment remains clinic scoped, audited, and tied to the clinic's own WABA.
- Meta approval is still required, but only friendly readiness states are exposed in the operational UI.

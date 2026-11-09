# Plan feature dependencies

`POST /api/v1/platform/plans` validates the complete feature set.
`PATCH /api/v1/platform/plans/:planId` validates dependencies when `features` is
supplied. Existing assigned-plan immutability checks still take precedence.

| Selected feature         | Required supporting features                    |
| ------------------------ | ----------------------------------------------- |
| appointments             | doctor_availability, services, patients         |
| token_queue              | appointments, plus its dependencies             |
| staff_custom_permissions | staff_management                                |
| reminders                | appointments, whatsapp, plus their dependencies |
| automation               | whatsapp                                        |
| advanced_reports         | reports                                         |

An incomplete set returns HTTP 400 with code
`PLAN_FEATURE_DEPENDENCIES_MISSING`, a readable `message`, and `missingFeatures`
(the missing transitive feature keys). No plan or feature rows are written.
The API never adds unrequested grants. Metadata-only changes do not rewrite a
legacy feature set; assigned commercial configurations remain immutable.

The plan editor proposes supporting features, requires review, and provides
**Create new version** for legacy plans. Save a reviewed replacement using a
unique code, then explicitly select it for the intended clinic in Billing.
Creating a plan alone does not reassign any subscription.

Doctor/receptionist limits are capacity limits, not staff creation. Doctor
profiles and linked staff memberships must be configured for the correct clinic.

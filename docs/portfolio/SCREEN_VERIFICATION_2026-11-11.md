# Screen-by-screen verification ledger

Target source 9a5b3ab, fetched 11 November 2026. Verification in progress. Previous reports reviewed an older running Docker image and do not substitute for these checks.

## Verification dimensions

For every screen record the role, route/entry, real backend request and response, loading/empty/populated/error behavior, English clarity, 390/768/1440 layout, horizontal overflow, vertical scroll reachability, footer/modal obstruction, keyboard focus, and save/reload behavior. A missing dependency is a blocked scenario, not a pass. Synthetic local data must be labelled and cannot prove real WhatsApp delivery.

## Coverage inventory

| Screen or state                                           | Status  |
| --------------------------------------------------------- | ------- |
| Login, valid and invalid credentials, password visibility | Pending |
| Signup, invalid email and duplicate registration          | Pending |
| Verification resend, unavailable mail                     | Pending |
| Activation, invalid/expired link                          | Pending |
| Forgot password, invalid email                            | Pending |
| Reset password, invalid/expired link                      | Pending |
| Forced password change / applicable account role          | Pending |
| Verified owner with no workspace, workspace creation      | Pending |
| Platform business list, empty/search/no results/populated | Pending |
| Add business, validation/save/reload                      | Pending |
| Business details, status changes and confirmation         | Pending |
| Platform Meta setup, configuration error                  | Pending |
| Platform business plans list/search/empty                 | Pending |
| Plan create/edit/validation/assigned/archived             | Pending |
| Business billing, no plan/no subscription                 | Pending |
| Subscription create/edit/dates/status                     | Pending |
| Payment form/validation/history                           | Pending |
| Admin read-only business dashboard                        | Pending |
| Admin read-only inbox and conversation                    | Pending |
| Admin read-only calendar and settings                     | Pending |
| Owner dashboard, counts, readiness and errors             | Pending |
| Inquiry list, filters, pagination and closed leads        | Pending |
| Inquiry detail, notes/status/save/reload/source chat      | Pending |
| Owner inbox, empty/list/search/filter                     | Pending |
| Conversation, long history, read states and composer      | Pending |
| Handoff/takeover and return to automation                 | Pending |
| Closed-window template eligibility and unavailable setup  | Pending |
| Calendar upcoming/history/day filters                     | Pending |
| Meeting details, approve/reject/cancel                    | Pending |
| Reschedule dialog, available slots and conflict/error     | Pending |
| Business profile, all fields, validation/save/reload      | Pending |
| FAQ editor, add/reorder/disable/preview/publish           | Pending |
| Availability, hours/breaks/types/closed dates             | Pending |
| WhatsApp settings, disconnected/error/readiness           | Pending |
| Business template assignment and approval dependencies    | Pending |
| Dirty-form navigation, cancel/discard, browser history    | Pending |
| Session expiry and unauthorized navigation                | Pending |
| Legacy deep links and product boundary                    | Pending |
| Public /a portal missing/invalid access                   | Pending |
| Not-found and application error boundaries                | Pending |
| Mobile navigation, desktop sidebar and settings selector  | Pending |
| Populated lists and long-content scrolling at all widths  | Pending |

## Environment checkpoint

Both Docker images are being rebuilt against 9a5b3ab. The new additive business-commerce migration requires local deployment before the new billing routes can be verified. No screen is marked complete merely because source or mocked tests exist.

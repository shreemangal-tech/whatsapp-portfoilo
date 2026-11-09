# WhatsApp provider adapter

WP-012 introduces a provider-neutral messaging boundary and the first official Meta WhatsApp Cloud API implementation. Business modules inject `MESSAGING_PROVIDER`; they must not construct Graph API URLs, Meta request bodies, or authorization headers.

## Boundary

`MessagingProvider` supports:

- text messages, including reply context and link-preview policy;
- interactive reply buttons and lists;
- approved template messages with body, header, and button parameters;
- read acknowledgements;
- paginated WhatsApp Business Account template catalog reads;
- webhook signature verification; and
- normalization of inbound messages and message-status callbacks.

The neutral event contract covers text, button replies, list replies, locations, unsupported message types, and the sent, delivered, read, and failed lifecycle. Malformed webhook items are ignored by the parser instead of being passed into business logic.

## Meta implementation

`MetaWhatsAppProvider` maps the neutral contract to `POST /{version}/{phone-number-id}/messages` and the WABA template-catalog endpoint. Graph API details are centralized in `whatsapp.config.ts`; the default is `v23.0`, configurable through `WHATSAPP_GRAPH_API_VERSION`. Do not add version literals elsewhere. Template pagination follows at most 20 provider pages and rejects any next-page URL outside the configured Graph API origin and version path, preventing credential forwarding to an untrusted URL.

Requests are validated before credentials can be transmitted. Provider failures use stable errors:

| Code                             | Retryable | Meaning                                                    |
| -------------------------------- | --------- | ---------------------------------------------------------- |
| `PROVIDER_AUTHENTICATION_FAILED` | no        | Meta rejected the clinic credential                        |
| `PROVIDER_REQUEST_INVALID`       | no        | local validation or a permanent Meta 4xx rejection         |
| `PROVIDER_RATE_LIMITED`          | yes       | Meta returned 429; retry metadata is retained when present |
| `PROVIDER_TRANSIENT_FAILURE`     | yes       | transport failure or Meta 5xx response                     |
| `PROVIDER_INVALID_RESPONSE`      | yes       | a successful response omitted the provider message ID      |

Only safe error metadata is retained. Access tokens and application secrets are never added to errors or logs, and logger redaction includes provider credential fields. The outbound dispatcher supplies clinic access tokens from encrypted connection storage; they are not environment-level shared credentials.

## Webhooks

Signature verification requires the exact raw request bytes and `X-Hub-Signature-256`. It uses HMAC-SHA256 with `META_APP_SECRET` and a constant-time comparison. If the secret is absent or the header is malformed, verification fails closed.

WP-013 implements the public webhook routes, raw-body capture, connection resolution, persistent deduplication, fast acknowledgement, and BullMQ handoff. WP-014 consumes those events into message and delivery state.

## Live verification boundary

Automated tests use sanitized payloads and an injected HTTP transport; they do not claim a live Meta connection. Final live verification requires a Meta application, WhatsApp Business Account, registered phone number ID, app secret, clinic access token with the required WhatsApp permissions, configured callback URL and verify token, and any template approvals used by the clinic.

Embedded Signup registration is exposed through the provider adapter as `registerPhoneNumber`. The Meta adapter sends `POST /{PHONE_NUMBER_ID}/register` with only `messaging_product: whatsapp` and the server-generated six-digit PIN. Application services do not issue raw Graph API registration requests.

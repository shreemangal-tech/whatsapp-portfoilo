# WhatsApp Information and Root Menu Flow

WP-018 adds the deterministic entry point for the clinic receptionist. The greeting, menu, and information responses use the clinic's current PostgreSQL records; no clinic identity, doctor, service, fee, schedule, or address is embedded in application code.

## Root menu

The initial greeting uses the clinic name and presents these stable actions:

- book an appointment
- manage existing appointments
- view doctor timings
- view fees
- view services
- view the clinic address
- request staff assistance

The booking and appointment actions enter the WP-016 and WP-017 flows. Staff assistance enters the handoff state used by WP-019. Global menu, back, cancel, and restart transitions continue to be owned by the versioned conversation state machine.

## Information responses

- Doctor timings list active doctors first. A signed, clinic-and-conversation-bound doctor selection then displays that doctor's active weekly schedule in clinic-local wall time.
- Fees are derived from active clinic services and active doctor-service assignments. Service defaults and doctor-specific fees are shown only when configured.
- Services show the active service name, duration, and optional description.
- Address is assembled from the clinic's stored address fields. If none are configured, the bot explicitly asks the patient to contact staff instead of inventing a location.

All identifiers received from interactive replies are revalidated using the resolved clinic. The response returns to the root-menu state after displaying information, while doctor selection remains in the timings subflow until a valid doctor is chosen.

## Message constraints

Interactive menu row identifiers are stable action names. Doctor selections use the compact signed interaction-token codec introduced with the booking flow. Text is clipped to the provider's message limit, and empty datasets produce explicit operational messages rather than sample data.

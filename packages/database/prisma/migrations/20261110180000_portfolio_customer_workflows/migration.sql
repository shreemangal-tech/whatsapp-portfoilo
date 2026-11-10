CREATE INDEX "portfolio_meetings_customer_start_idx"
  ON "portfolio_meetings" ("clinic_id", "customer_phone", "starts_at");

CREATE INDEX "portfolio_inquiries_clinic_page_idx"
  ON "portfolio_inquiries" ("clinic_id", "updated_at" DESC, "id" DESC);

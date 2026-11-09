ALTER TABLE "doctor_weekly_schedules"
  ADD CONSTRAINT "doctor_weekly_schedules_weekday_check" CHECK ("weekday" BETWEEN 0 AND 6),
  ADD CONSTRAINT "doctor_weekly_schedules_time_order_check" CHECK ("start_local_time" < "end_local_time");

ALTER TABLE "doctor_schedule_breaks"
  ADD CONSTRAINT "doctor_schedule_breaks_weekday_check" CHECK ("weekday" BETWEEN 0 AND 6),
  ADD CONSTRAINT "doctor_schedule_breaks_time_order_check" CHECK ("start_local_time" < "end_local_time");

ALTER TABLE "doctor_schedule_exceptions"
  ADD CONSTRAINT "doctor_schedule_exceptions_hours_check" CHECK (
    ("type" = 'CLOSED' AND "custom_start_local_time" IS NULL AND "custom_end_local_time" IS NULL)
    OR
    ("type" = 'CUSTOM_HOURS' AND "custom_start_local_time" IS NOT NULL AND "custom_end_local_time" IS NOT NULL AND "custom_start_local_time" < "custom_end_local_time")
  );

-- CreateTable
CREATE TABLE "clinic_opening_hours" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "weekday" INTEGER NOT NULL,
    "start_local_time" TIME(0) NOT NULL,
    "end_local_time" TIME(0) NOT NULL,

    CONSTRAINT "clinic_opening_hours_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "clinic_opening_hours_weekday_check" CHECK ("weekday" BETWEEN 0 AND 6),
    CONSTRAINT "clinic_opening_hours_time_order_check" CHECK ("start_local_time" < "end_local_time")
);

-- CreateIndex
CREATE INDEX "clinic_opening_hours_clinic_id_weekday_idx" ON "clinic_opening_hours"("clinic_id", "weekday");

-- CreateIndex
CREATE UNIQUE INDEX "clinic_opening_hours_clinic_id_weekday_start_local_time_end_local_time_key"
ON "clinic_opening_hours"("clinic_id", "weekday", "start_local_time", "end_local_time");

-- AddForeignKey
ALTER TABLE "clinic_opening_hours"
ADD CONSTRAINT "clinic_opening_hours_clinic_id_fkey"
FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

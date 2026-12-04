ALTER TABLE "finance"."FeeTemplate"
ADD COLUMN "examClearanceRequired" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "finance"."FeeInstallmentPlan" (
  "id" TEXT NOT NULL,
  "schoolId" TEXT NOT NULL,
  "schoolYearKey" TEXT NOT NULL,
  "calendarPatternId" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FeeInstallmentPlan_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "FeeInstallmentPlan_schoolId_schoolYearKey_key"
ON "finance"."FeeInstallmentPlan"("schoolId", "schoolYearKey");
CREATE INDEX "FeeInstallmentPlan_schoolId_isActive_idx"
ON "finance"."FeeInstallmentPlan"("schoolId", "isActive");

CREATE TABLE "finance"."FeeInstallmentPeriod" (
  "id" TEXT NOT NULL,
  "planId" TEXT NOT NULL,
  "academicPeriodId" TEXT NOT NULL,
  "periodLabel" TEXT NOT NULL,
  "periodOrder" INTEGER NOT NULL,
  "percentage" DOUBLE PRECISION NOT NULL,
  "dueDate" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FeeInstallmentPeriod_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "FeeInstallmentPeriod_planId_fkey"
    FOREIGN KEY ("planId") REFERENCES "finance"."FeeInstallmentPlan"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "FeeInstallmentPeriod_planId_academicPeriodId_key"
ON "finance"."FeeInstallmentPeriod"("planId", "academicPeriodId");
CREATE INDEX "FeeInstallmentPeriod_planId_periodOrder_idx"
ON "finance"."FeeInstallmentPeriod"("planId", "periodOrder");

ALTER TABLE "finance"."FeePayment"
ADD COLUMN "installmentPeriodId" TEXT;

CREATE INDEX "FeePayment_schoolId_installmentPeriodId_idx"
ON "finance"."FeePayment"("schoolId", "installmentPeriodId");

ALTER TABLE "finance"."FeePayment"
ADD CONSTRAINT "FeePayment_installmentPeriodId_fkey"
FOREIGN KEY ("installmentPeriodId") REFERENCES "finance"."FeeInstallmentPeriod"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

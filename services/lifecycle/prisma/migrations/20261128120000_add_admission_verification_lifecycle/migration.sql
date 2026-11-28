ALTER TABLE "lifecycle"."AdmissionApplication"
  ADD COLUMN IF NOT EXISTS "entranceMode" TEXT,
  ADD COLUMN IF NOT EXISTS "entrancePublishedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "entrancePassedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "entranceInviteSentAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "parentEmailVerifiedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "documentsRequestedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "credentialsSentAt" TIMESTAMP(3);

ALTER TABLE "lifecycle"."AdmissionDocument"
  ADD COLUMN IF NOT EXISTS "storageKey" TEXT,
  ADD COLUMN IF NOT EXISTS "uploadTokenHash" TEXT,
  ADD COLUMN IF NOT EXISTS "scanStatus" TEXT,
  ADD COLUMN IF NOT EXISTS "scannedAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "lifecycle"."AdmissionEntranceSubject" (
  "id" TEXT NOT NULL,
  "schoolId" TEXT NOT NULL,
  "applicationId" TEXT,
  "name" TEXT NOT NULL,
  "code" TEXT,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AdmissionEntranceSubject_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "lifecycle"."AdmissionEntranceQuestion" (
  "id" TEXT NOT NULL,
  "schoolId" TEXT NOT NULL,
  "subjectId" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "sourceQuestionId" TEXT,
  "snapshotJson" JSONB NOT NULL,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AdmissionEntranceQuestion_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "lifecycle"."AdmissionEntranceResult" (
  "id" TEXT NOT NULL,
  "schoolId" TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "subjectId" TEXT NOT NULL,
  "attempt" INTEGER NOT NULL DEFAULT 1,
  "marksObtained" DECIMAL(65, 30),
  "maxMarks" DECIMAL(65, 30),
  "outcome" TEXT NOT NULL,
  "notes" TEXT,
  "recordedBy" TEXT NOT NULL,
  "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AdmissionEntranceResult_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "lifecycle"."AdmissionDocumentRequest" (
  "id" TEXT NOT NULL,
  "schoolId" TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "docType" TEXT NOT NULL,
  "required" BOOLEAN NOT NULL DEFAULT true,
  "status" TEXT NOT NULL DEFAULT 'REQUESTED',
  "dueAt" TIMESTAMP(3),
  "requestedBy" TEXT NOT NULL,
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewedBy" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "rejectionReason" TEXT,
  CONSTRAINT "AdmissionDocumentRequest_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "lifecycle"."AdmissionEmailVerification" (
  "id" TEXT NOT NULL,
  "schoolId" TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "purpose" TEXT NOT NULL DEFAULT 'APPLICATION_PARENT_EMAIL',
  "recipient" TEXT NOT NULL,
  "codeHash" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "resendCount" INTEGER NOT NULL DEFAULT 0,
  "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "consumedAt" TIMESTAMP(3),
  CONSTRAINT "AdmissionEmailVerification_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "lifecycle"."AdmissionVerifiedEmail" (
  "id" TEXT NOT NULL,
  "schoolId" TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "verifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "verifiedBy" TEXT,
  CONSTRAINT "AdmissionVerifiedEmail_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "lifecycle"."AdmissionEntranceInvite" (
  "id" TEXT NOT NULL,
  "schoolId" TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "recipient" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AdmissionEntranceInvite_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "lifecycle"."AdmissionEmailDelivery" (
  "id" TEXT NOT NULL,
  "schoolId" TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "templateKey" TEXT NOT NULL,
  "recipient" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "bodyPreview" TEXT NOT NULL,
  "encryptedBody" TEXT,
  "provider" TEXT,
  "providerMessageId" TEXT,
  "status" TEXT NOT NULL,
  "sentBy" TEXT,
  "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "error" TEXT,
  CONSTRAINT "AdmissionEmailDelivery_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "lifecycle"."AdmissionStageEvent" (
  "id" TEXT NOT NULL,
  "schoolId" TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "fromStage" TEXT,
  "toStage" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "actorId" TEXT,
  "actorRole" TEXT,
  "metadataJson" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AdmissionStageEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "lifecycle"."AdmissionMutationIdempotency" (
  "id" TEXT NOT NULL,
  "schoolId" TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "resultJson" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AdmissionMutationIdempotency_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "AdmissionEntranceSubject_school_active_order_idx" ON "lifecycle"."AdmissionEntranceSubject"("schoolId", "isActive", "sortOrder");
CREATE INDEX IF NOT EXISTS "AdmissionEntranceSubject_application_idx" ON "lifecycle"."AdmissionEntranceSubject"("applicationId");
CREATE INDEX IF NOT EXISTS "AdmissionEntranceQuestion_school_subject_order_idx" ON "lifecycle"."AdmissionEntranceQuestion"("schoolId", "subjectId", "sortOrder");
CREATE UNIQUE INDEX IF NOT EXISTS "AdmissionEntranceResult_application_subject_attempt_key" ON "lifecycle"."AdmissionEntranceResult"("applicationId", "subjectId", "attempt");
CREATE INDEX IF NOT EXISTS "AdmissionEntranceResult_school_application_idx" ON "lifecycle"."AdmissionEntranceResult"("schoolId", "applicationId");
CREATE UNIQUE INDEX IF NOT EXISTS "AdmissionDocumentRequest_application_docType_key" ON "lifecycle"."AdmissionDocumentRequest"("applicationId", "docType");
CREATE INDEX IF NOT EXISTS "AdmissionDocumentRequest_school_status_idx" ON "lifecycle"."AdmissionDocumentRequest"("schoolId", "status");
CREATE INDEX IF NOT EXISTS "AdmissionEmailVerification_school_application_purpose_idx" ON "lifecycle"."AdmissionEmailVerification"("schoolId", "applicationId", "purpose");
CREATE INDEX IF NOT EXISTS "AdmissionEmailVerification_application_recipient_idx" ON "lifecycle"."AdmissionEmailVerification"("applicationId", "recipient");
CREATE UNIQUE INDEX IF NOT EXISTS "AdmissionVerifiedEmail_application_email_key" ON "lifecycle"."AdmissionVerifiedEmail"("applicationId", "email");
CREATE INDEX IF NOT EXISTS "AdmissionVerifiedEmail_school_application_idx" ON "lifecycle"."AdmissionVerifiedEmail"("schoolId", "applicationId");
CREATE UNIQUE INDEX IF NOT EXISTS "AdmissionEntranceInvite_tokenHash_key" ON "lifecycle"."AdmissionEntranceInvite"("tokenHash");
CREATE INDEX IF NOT EXISTS "AdmissionEntranceInvite_school_application_idx" ON "lifecycle"."AdmissionEntranceInvite"("schoolId", "applicationId");
CREATE INDEX IF NOT EXISTS "AdmissionEntranceInvite_application_recipient_idx" ON "lifecycle"."AdmissionEntranceInvite"("applicationId", "recipient");
CREATE INDEX IF NOT EXISTS "AdmissionEmailDelivery_school_application_sent_idx" ON "lifecycle"."AdmissionEmailDelivery"("schoolId", "applicationId", "sentAt");
CREATE INDEX IF NOT EXISTS "AdmissionStageEvent_school_application_created_idx" ON "lifecycle"."AdmissionStageEvent"("schoolId", "applicationId", "createdAt");
CREATE UNIQUE INDEX IF NOT EXISTS "AdmissionMutationIdempotency_application_action_key_key" ON "lifecycle"."AdmissionMutationIdempotency"("applicationId", "action", "idempotencyKey");
CREATE INDEX IF NOT EXISTS "AdmissionMutationIdempotency_school_application_idx" ON "lifecycle"."AdmissionMutationIdempotency"("schoolId", "applicationId");

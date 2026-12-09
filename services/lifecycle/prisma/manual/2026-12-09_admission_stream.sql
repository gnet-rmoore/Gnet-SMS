-- First-class Arts/Science stream on admission applications.
-- Additive and idempotent: legacy applications keep their stream in notes,
-- which the lifecycle service still parses as a fallback. A JSON backfill is
-- intentionally left to application code (casting arbitrary notes to jsonb in
-- SQL would fail on legacy free-text notes).
ALTER TABLE "lifecycle"."AdmissionApplication"
  ADD COLUMN IF NOT EXISTS "stream" TEXT;

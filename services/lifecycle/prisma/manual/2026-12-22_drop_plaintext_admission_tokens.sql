-- Plaintext bearer tokens are no longer stored on admission applications.
--
-- Status links now use a stateless HMAC token derived from the application id
-- (services/lifecycle/src/lib/tokenSigning.ts), so the raw status token does not
-- need to live in the database. The legacy statusTokenHash column is kept so
-- links issued before this change keep working. The entrance token raw column
-- was never read (the invite table stores only token hashes).
--
-- The lifecycle entrypoint runs `prisma db push`, which drops both columns from
-- the schema automatically; this file is for deployments that apply SQL by hand.
ALTER TABLE "lifecycle"."AdmissionApplication"
  DROP COLUMN IF EXISTS "accessToken";
ALTER TABLE "lifecycle"."AdmissionApplication"
  DROP COLUMN IF EXISTS "entranceToken";

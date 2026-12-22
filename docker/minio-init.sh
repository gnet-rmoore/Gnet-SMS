#!/bin/sh
# Ensure buckets exist. Public download is only enabled for browser-facing
# assets (classroom attachments, receipt links, school branding). Admission
# documents contain PII and are always private: staff/applicants use presigned
# URLs. CORS is enabled server-wide via MINIO_API_CORS_ALLOW_ORIGIN.
# Do not fail the stack if disk is full — log and continue.
set -u

mc alias set local http://minio:9000 "${MINIO_ROOT_USER:-smsminio}" "${MINIO_ROOT_PASSWORD:-smsminio-secret}" || exit 0

for bucket in sms-classroom sms-receipts sms-school-assets; do
  mc mb -p "local/${bucket}" 2>/dev/null || true
  if ! mc anonymous set download "local/${bucket}"; then
    echo "[minio-init] warn: could not set public download on ${bucket} (continuing)"
  fi
done

# Admission documents must never be anonymously readable (also revokes a
# previously public policy on existing deployments).
mc mb -p "local/sms-admissions" 2>/dev/null || true
if ! mc anonymous set none "local/sms-admissions"; then
  echo "[minio-init] warn: could not make sms-admissions private (continuing)"
fi

echo "[minio-init] buckets ready (public: sms-classroom, sms-receipts, sms-school-assets; private: sms-admissions)"
exit 0

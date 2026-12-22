import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  HeadBucketCommand,
  CreateBucketCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import crypto from "node:crypto";
import { fetchWithTimeout } from "./fetchTimeout";

const BUCKET = process.env.S3_BUCKET || "sms-admissions";
const REGION = process.env.S3_REGION || "us-east-1";
const ENDPOINT = process.env.S3_ENDPOINT; // e.g. http://minio:9000
const PUBLIC_BASE = (process.env.S3_PUBLIC_URL || ENDPOINT || "").replace(/\/$/, "");
const FORCE_PATH = process.env.S3_FORCE_PATH_STYLE !== "false";

let internalClient: S3Client | null = null;
let bucketReady = false;

function credentials() {
  const accessKeyId = process.env.S3_ACCESS_KEY_ID;
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY;
  if (!accessKeyId || !secretAccessKey) return null;
  return { accessKeyId, secretAccessKey };
}

/** Server-side client (Docker DNS: http://minio:9000). */
function getClient(): S3Client | null {
  const creds = credentials();
  if (!creds) return null;
  if (!internalClient) {
    internalClient = new S3Client({
      region: REGION,
      endpoint: ENDPOINT || undefined,
      forcePathStyle: FORCE_PATH,
      credentials: creds,
    });
  }
  return internalClient;
}

/** Sign for the browser-reachable host (S3_PUBLIC_URL), not internal minio DNS. */
function getBrowserSigningClient(): S3Client | null {
  const creds = credentials();
  if (!creds || !PUBLIC_BASE) return null;
  return new S3Client({
    region: REGION,
    endpoint: PUBLIC_BASE,
    forcePathStyle: FORCE_PATH,
    credentials: creds,
  });
}

export function storageEnabled(): boolean {
  return Boolean(getClient());
}

/** Recover the object key from a stored public-style file URL (legacy rows). */
export function storageKeyFromFileUrl(fileUrl: string): string | null {
  const value = String(fileUrl || "");
  const prefix = PUBLIC_BASE ? `${PUBLIC_BASE}/${BUCKET}/` : "";
  if (prefix && value.startsWith(prefix)) return value.slice(prefix.length);
  if (value.startsWith("local://")) return value.slice("local://".length);
  return null;
}

/** Short-lived signed GET for reviewing an admission document. */
export async function createAdmissionDownloadUrl(storageKey: string): Promise<string | null> {
  const key = String(storageKey || "").trim();
  if (!key) return null;
  const s3 = getClient();
  if (!s3) return null;
  const command = new GetObjectCommand({ Bucket: BUCKET, Key: key });
  const signingClient = getBrowserSigningClient() || s3;
  return getSignedUrl(signingClient, command, { expiresIn: 300 });
}

/**
 * Verify what was actually uploaded. Returns null when S3 is not configured
 * (development fallback) or the object is missing.
 */
export async function headAdmissionObject(
  storageKey: string
): Promise<{ size: number | null; contentType: string | null } | null> {
  const key = String(storageKey || "").trim();
  if (!key) return null;
  const s3 = getClient();
  if (!s3) return null;
  try {
    const head = await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }));
    return {
      size: typeof head.ContentLength === "number" ? head.ContentLength : null,
      contentType: head.ContentType || null,
    };
  } catch (err: any) {
    if (Number(err?.$metadata?.httpStatusCode) === 404) return null;
    throw Object.assign(new Error("Could not verify the uploaded object"), {
      status: 503,
      code: "UPLOAD_VERIFY_FAILED",
    });
  }
}

/** Remove an object that failed validation so rejected uploads don't linger. */
export async function deleteAdmissionObject(storageKey: string): Promise<void> {
  const key = String(storageKey || "").trim();
  if (!key) return;
  const s3 = getClient();
  if (!s3) return;
  try {
    await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
  } catch (err: any) {
    console.warn("[storage] delete object failed:", err?.message || err);
  }
}

/**
 * Detect the document type from magic bytes. Only the types the admission flow
 * accepts are recognized; anything else returns null.
 */
export function sniffDocumentMime(bytes: Uint8Array): string | null {
  const b = Buffer.from(bytes);
  if (b.length >= 5 && b.subarray(0, 5).toString("latin1") === "%PDF-") {
    return "application/pdf";
  }
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    b.length >= 8 &&
    b[0] === 0x89 &&
    b[1] === 0x50 &&
    b[2] === 0x4e &&
    b[3] === 0x47 &&
    b[4] === 0x0d &&
    b[5] === 0x0a &&
    b[6] === 0x1a &&
    b[7] === 0x0a
  ) {
    return "image/png";
  }
  if (b.length >= 6) {
    const head = b.subarray(0, 6).toString("latin1");
    if (head === "GIF87a" || head === "GIF89a") return "image/gif";
  }
  if (
    b.length >= 12 &&
    b.subarray(0, 4).toString("latin1") === "RIFF" &&
    b.subarray(8, 12).toString("latin1") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

/**
 * Read the first bytes of an uploaded object and sniff its real type.
 * `undefined` = storage not configured (development), `null` = unrecognized.
 */
export async function sniffAdmissionObjectMime(
  storageKey: string
): Promise<string | null | undefined> {
  const key = String(storageKey || "").trim();
  if (!key) return undefined;
  const s3 = getClient();
  if (!s3) return undefined;
  const res = await s3.send(
    new GetObjectCommand({ Bucket: BUCKET, Key: key, Range: "bytes=0-15" })
  );
  const body: any = res.Body;
  if (!body) return null;
  const bytes =
    typeof body.transformToByteArray === "function"
      ? await body.transformToByteArray()
      : await new Promise<Buffer>((resolve, reject) => {
          const chunks: Buffer[] = [];
          body.on("data", (chunk: Buffer) => chunks.push(chunk));
          body.on("end", () => resolve(Buffer.concat(chunks)));
          body.on("error", reject);
        });
  return sniffDocumentMime(bytes);
}

async function ensureBucket(s3: S3Client) {
  if (bucketReady) return;
  try {
    await s3.send(new HeadBucketCommand({ Bucket: BUCKET }));
  } catch {
    try {
      await s3.send(new CreateBucketCommand({ Bucket: BUCKET }));
    } catch (err: any) {
      // BucketAlreadyOwnedByYou etc.
      console.warn("[storage] createBucket:", err.message);
    }
  }
  bucketReady = true;
}

/**
 * One S3 key segment: no slashes, dots or traversal, bounded length.
 * `docType` and ids come from clients, so they must never shape the path (A-15).
 */
export function safeStorageSegment(value: unknown, fallback = "OTHER"): string {
  const segment = String(value ?? "")
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
  return segment || fallback;
}

export type PresignResult = {
  uploadUrl: string;
  fileUrl: string;
  storageKey: string;
  expiresIn: number;
  scanStatus: "PENDING_SCAN";
};

/**
 * Create a presigned PUT URL for an admission document.
 * When S3 is unset, returns a data-url placeholder workflow (client posts base64 via confirm).
 */
export async function createAdmissionUploadUrl(opts: {
  schoolId: string;
  applicationId: string;
  docType: string;
  fileName: string;
  mimeType: string;
}): Promise<PresignResult> {
  const safeName = opts.fileName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
  const safeSchool = safeStorageSegment(opts.schoolId, "school");
  const safeApplication = safeStorageSegment(opts.applicationId, "application");
  const safeDocType = safeStorageSegment(opts.docType, "OTHER").toUpperCase();
  const storageKey = `admissions/${safeSchool}/${safeApplication}/${safeDocType}/${Date.now()}-${safeName}`;
  if (!storageKey.startsWith(`admissions/${safeSchool}/`)) {
    throw new Error("Invalid admission storage key");
  }
  const expiresIn = 900;
  const s3 = getClient();

  if (!s3) {
    // Dev fallback: client will POST content to confirm endpoint as data URL.
    return {
      uploadUrl: "",
      fileUrl: `local://${storageKey}`,
      storageKey,
      expiresIn,
      scanStatus: "PENDING_SCAN",
    };
  }

  await ensureBucket(s3);
  const command = new PutObjectCommand({
    Bucket: BUCKET,
    Key: storageKey,
    ContentType: opts.mimeType || "application/octet-stream",
  });
  const signingClient = getBrowserSigningClient() || s3;
  const uploadUrl = await getSignedUrl(signingClient, command, { expiresIn });
  const fileUrl = PUBLIC_BASE
    ? `${PUBLIC_BASE}/${BUCKET}/${storageKey}`
    : `s3://${BUCKET}/${storageKey}`;

  return { uploadUrl, fileUrl, storageKey, expiresIn, scanStatus: "PENDING_SCAN" };
}

/**
 * Canonical URL for a stored admission object. Matches what
 * createAdmissionUploadUrl returns, so confirm can require an exact match
 * instead of trusting client text (A-14).
 */
export function admissionFileUrl(storageKey: string): string {
  const key = String(storageKey || "").trim();
  if (!key) return "";
  if (!getClient()) return `local://${key}`;
  return PUBLIC_BASE ? `${PUBLIC_BASE}/${BUCKET}/${key}` : `s3://${BUCKET}/${key}`;
}

/**
 * Async virus scan - ClamAV when CLAMAV_URL is set.
 *
 * No scanner configured means the feature is not part of the deployment, so
 * uploads proceed with a loud warning (same contract as CAPTCHA). Deployments
 * that require a scanner can set VIRUS_SCAN_REQUIRE_SCANNER=true to block
 * instead. A configured scanner that is unreachable still honors
 * VIRUS_SCAN_FAIL_OPEN, so an outage never silently accepts a file.
 */
export async function runVirusScan(storageKey: string): Promise<"CLEAN" | "INFECTED"> {
  if (process.env.VIRUS_SCAN_FORCE_INFECTED === "true") return "INFECTED";

  // Explicit setting wins; otherwise fail open only outside production.
  const failOpenEnv = process.env.VIRUS_SCAN_FAIL_OPEN;
  const failOpen =
    failOpenEnv !== undefined
      ? failOpenEnv === "true"
      : process.env.NODE_ENV !== "production";

  const clamUrl = process.env.CLAMAV_URL?.trim();
  if (!clamUrl) {
    console.warn(
      "[storage] CLAMAV_URL is not set - admission uploads are accepted without a virus scan"
    );
    if (process.env.VIRUS_SCAN_REQUIRE_SCANNER === "true") {
      const err: any = new Error("Virus scanning is not configured - upload blocked");
      err.status = 503;
      err.code = "SCAN_UNAVAILABLE";
      throw err;
    }
    return "CLEAN";
  }

  try {
    const res = await fetchWithTimeout(
      `${clamUrl.replace(/\/$/, "")}/scan`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: storageKey }),
      },
      60_000
    );
    if (!res.ok) {
      console.warn("[storage] ClamAV scan HTTP error:", res.status);
      if (!failOpen) {
        const err: any = new Error("Virus scan unavailable — upload blocked");
        err.status = 503;
        err.code = "SCAN_UNAVAILABLE";
        throw err;
      }
      return "CLEAN";
    }
    const data = (await res.json()) as { status?: string; result?: string };
    const verdict = String(data.status || data.result || "").toUpperCase();
    return verdict === "INFECTED" || verdict === "FOUND" ? "INFECTED" : "CLEAN";
  } catch (err: any) {
    if (err?.code === "SCAN_UNAVAILABLE") throw err;
    console.warn("[storage] ClamAV scan failed:", err?.message || err);
    if (!failOpen) {
      const blocked: any = new Error("Virus scan unavailable — upload blocked");
      blocked.status = 503;
      blocked.code = "SCAN_UNAVAILABLE";
      throw blocked;
    }
    return "CLEAN";
  }
}

/** @deprecated Use runVirusScan */
export async function runVirusScanStub(storageKey: string): Promise<"CLEAN" | "INFECTED"> {
  return runVirusScan(storageKey);
}

export function assertAllowedMime(mimeType: string) {
  const allowed = [
    "application/pdf",
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif",
  ];
  if (!allowed.includes(mimeType)) {
    const err: any = new Error(`MIME type not allowed: ${mimeType}`);
    err.status = 400;
    err.code = "INVALID_MIME";
    throw err;
  }
}

export function newObjectId(): string {
  return crypto.randomBytes(8).toString("hex");
}

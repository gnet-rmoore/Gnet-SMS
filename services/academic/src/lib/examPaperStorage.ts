import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
  HeadBucketCommand,
  CreateBucketCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const BUCKET = process.env.S3_BUCKET || "sms-exam-papers";
const REGION = process.env.S3_REGION || "us-east-1";
const ENDPOINT = process.env.S3_ENDPOINT;
const FORCE_PATH = process.env.S3_FORCE_PATH_STYLE !== "false";
/** Hard cap for exam-paper PDFs; enforced again on confirm via HeadObject. */
export const EXAM_PAPER_MAX_BYTES =
  Number(process.env.EXAM_PAPER_MAX_BYTES) > 0
    ? Number(process.env.EXAM_PAPER_MAX_BYTES)
    : 25 * 1024 * 1024;

let client: S3Client | null = null;
let bucketReady = false;

function getClient(): S3Client | null {
  if (!process.env.S3_ACCESS_KEY_ID || !process.env.S3_SECRET_ACCESS_KEY) {
    return null;
  }
  if (!client) {
    client = new S3Client({
      region: REGION,
      endpoint: ENDPOINT || undefined,
      forcePathStyle: FORCE_PATH,
      credentials: {
        accessKeyId: process.env.S3_ACCESS_KEY_ID,
        secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
      },
    });
  }
  return client;
}

export function examPaperStorageEnabled(): boolean {
  return Boolean(getClient());
}

async function ensureBucket(s3: S3Client) {
  if (bucketReady) return;
  try {
    await s3.send(new HeadBucketCommand({ Bucket: BUCKET }));
  } catch {
    try {
      await s3.send(new CreateBucketCommand({ Bucket: BUCKET }));
    } catch (err: any) {
      console.warn("[exam-paper-storage] createBucket:", err.message);
    }
  }
  bucketReady = true;
}

export type ExamPaperPresignResult = {
  uploadUrl: string;
  storageKey: string;
  expiresIn: number;
};

export function assertExamPaperMime(mimeType: string) {
  if (mimeType !== "application/pdf") {
    const err: any = new Error("Only PDF files are allowed for exam papers");
    err.status = 400;
    throw err;
  }
}

export async function createExamPaperUploadUrl(opts: {
  schoolId: string;
  examId: string;
  fileName: string;
  mimeType: string;
}): Promise<ExamPaperPresignResult> {
  assertExamPaperMime(opts.mimeType || "application/pdf");
  const safeName = opts.fileName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
  const storageKey = `exam-papers/${opts.schoolId}/${opts.examId}/${Date.now()}-${safeName}`;
  const expiresIn = 900;
  const s3 = getClient();

  if (!s3) {
    return {
      uploadUrl: "",
      storageKey,
      expiresIn,
    };
  }

  await ensureBucket(s3);
  const command = new PutObjectCommand({
    Bucket: BUCKET,
    Key: storageKey,
    ContentType: "application/pdf",
  });
  const uploadUrl = await getSignedUrl(s3, command, { expiresIn });

  return { uploadUrl, storageKey, expiresIn };
}

export async function createExamPaperDownloadUrl(
  storageKey: string,
  expiresIn = 600
): Promise<string | null> {
  const s3 = getClient();
  if (!s3 || !storageKey) return null;
  await ensureBucket(s3);
  const command = new GetObjectCommand({ Bucket: BUCKET, Key: storageKey });
  return getSignedUrl(s3, command, { expiresIn });
}

async function streamToBuffer(body: any): Promise<Buffer> {
  if (!body) return Buffer.alloc(0);
  if (Buffer.isBuffer(body)) return body;
  if (typeof body.transformToByteArray === "function") {
    return Buffer.from(await body.transformToByteArray());
  }
  const chunks: Buffer[] = [];
  for await (const chunk of body) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

export type ExamPaperObjectCheck = {
  exists: boolean;
  size: number | null;
  contentType: string | null;
  isPdf: boolean;
};

/**
 * Verify an uploaded paper object before attaching it. Returns null when S3 is
 * not configured (local/dev mode) so the caller can decide.
 *
 * Content-Type is client-supplied at upload time, so the PDF check also reads
 * the first five bytes ("%PDF-").
 */
export async function verifyExamPaperObject(
  storageKey: string
): Promise<ExamPaperObjectCheck | null> {
  const s3 = getClient();
  if (!s3 || !storageKey) return null;
  try {
    const head = await s3.send(
      new HeadObjectCommand({ Bucket: BUCKET, Key: storageKey })
    );
    let isPdf =
      String(head.ContentType || "").toLowerCase() === "application/pdf";
    try {
      const range = await s3.send(
        new GetObjectCommand({ Bucket: BUCKET, Key: storageKey, Range: "bytes=0-4" })
      );
      const bytes = await streamToBuffer(range.Body);
      isPdf = bytes.subarray(0, 5).toString("latin1") === "%PDF-";
    } catch {
      /* keep the content-type result */
    }
    return {
      exists: true,
      size: head.ContentLength ?? null,
      contentType: head.ContentType ?? null,
      isPdf,
    };
  } catch (err: any) {
    const status = err?.$metadata?.httpStatusCode;
    if (status === 404 || err?.name === "NotFound" || err?.name === "NoSuchKey") {
      return { exists: false, size: null, contentType: null, isPdf: false };
    }
    throw err;
  }
}

/** A-28: store a versioned rendered document PDF in the same object bucket. */
export async function putExamObject(
  storageKey: string,
  data: Buffer,
  contentType = "application/pdf"
): Promise<boolean> {
  const s3 = getClient();
  if (!s3 || !storageKey) return false;
  await ensureBucket(s3);
  await s3.send(
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: storageKey,
      Body: data,
      ContentType: contentType,
    })
  );
  return true;
}

/** A-28: read a stored document PDF for a release-gated download. */
export async function getExamObject(storageKey: string): Promise<Buffer | null> {
  const s3 = getClient();
  if (!s3 || !storageKey) return null;
  await ensureBucket(s3);
  try {
    const result = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: storageKey }));
    return await streamToBuffer(result.Body);
  } catch (err: any) {
    if (err?.$metadata?.httpStatusCode === 404 || err?.name === "NoSuchKey") return null;
    throw err;
  }
}

/** Best-effort object deletion (clear/replace). Never blocks the DB update. */
export async function deleteExamPaperObject(storageKey: string | null | undefined) {
  const s3 = getClient();
  if (!s3 || !storageKey) return;
  try {
    await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: storageKey }));
  } catch (err: any) {
    console.warn("[exam-paper-storage] delete failed:", err?.message || err);
  }
}

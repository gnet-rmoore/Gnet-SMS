/** Public base URL of the web app (used for QR verification links). */
export function appBaseUrl(): string {
  const raw = process.env.APP_URL || process.env.CORS_ORIGIN || "";
  const first = raw.split(",")[0]?.trim().replace(/\/+$/, "");
  return first || "https://gnetsms.com";
}

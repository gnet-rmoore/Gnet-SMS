import { normalizeStudentStream, STUDENT_STREAM_LABELS } from "../lib/studentStreams";

/** Arts (violet) / Science (teal) badge. Renders nothing when no stream is set. */
export function StreamBadge({
  stream,
  className = "",
}: {
  stream?: string | null;
  className?: string;
}) {
  const normalized = normalizeStudentStream(stream);
  if (!normalized) return null;
  const tone =
    normalized === "ARTS"
      ? "bg-violet-50 text-violet-700 border-violet-100"
      : "bg-teal-50 text-teal-700 border-teal-100";
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-lg text-[11px] font-bold uppercase tracking-wide border ${tone} ${className}`}
    >
      {STUDENT_STREAM_LABELS[normalized]}
    </span>
  );
}

/** Student-context alias kept for existing call sites. */
export const StudentStreamBadge = StreamBadge;

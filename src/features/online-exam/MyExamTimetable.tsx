import React from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, CalendarDays, Download, Loader2, MapPin, Ticket } from "lucide-react";
import { useAuthStore } from "../../store/authStore";
import { api } from "../../services/api";
import { downloadPdf } from "../../lib/pdf-download";
import { generateAdmitCardPdf } from "../exam-details/components/admitCardPdf";

type AdmitCard = {
  allocationId: string;
  examId: string;
  examTitle: string;
  scheduleId: string | null;
  startAt: string | null;
  endAt: string | null;
  venueName: string | null;
  seatNumber: string | null;
  status: string;
  checkedInAt: string | null;
  code: string | null;
  issuedAt: string | null;
  supersededByCode: string | null;
  codeUsable: boolean;
};

type Child = { id: string; name: string; photoUrl?: string | null };

function formatWhen(card: AdmitCard): string {
  if (!card.startAt) return "Sitting time not published";
  const start = new Date(card.startAt);
  const end = card.endAt ? new Date(card.endAt) : null;
  return `${start.toLocaleString()}${end ? ` – ${end.toLocaleTimeString()}` : ""}`;
}

function cardStatus(card: AdmitCard): { label: string; tone: string } {
  if (card.checkedInAt) return { label: "Checked in", tone: "bg-emerald-100 text-emerald-700" };
  if (card.status === "REVOKED") return { label: "Revoked", tone: "bg-rose-100 text-rose-700" };
  if (card.codeUsable) return { label: "Ready", tone: "bg-indigo-100 text-indigo-700" };
  if (card.status === "ISSUED") return { label: "Issued", tone: "bg-slate-100 text-slate-700" };
  return { label: card.status, tone: "bg-slate-100 text-slate-700" };
}

/**
 * "My exam timetable": a student's own admit cards and sitting times, or a
 * parent's view of a linked child. The server enforces self/parent access.
 */
export default function MyExamTimetable() {
  const { school, user } = useAuthStore();
  const { slug } = useParams();
  const isParent = user?.role === "PARENT";
  const [children, setChildren] = React.useState<Child[]>([]);
  const [studentId, setStudentId] = React.useState<string | null>(
    user?.role === "STUDENT" ? user.id : null
  );
  const [studentName, setStudentName] = React.useState<string>(user?.name || "");
  const [cards, setCards] = React.useState<AdmitCard[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [printing, setPrinting] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!isParent || !user?.id) return;
    let cancelled = false;
    void (async () => {
      try {
        const kids = await api.get(`/api/parents/${user.id}/children`);
        if (cancelled) return;
        const list: Child[] = Array.isArray(kids) ? kids : [];
        setChildren(list);
        if (list.length) {
          setStudentId(list[0].id);
          setStudentName(list[0].name || "");
        }
      } catch {
        /* the page stays empty; the server is the authority anyway */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isParent, user?.id]);

  React.useEffect(() => {
    if (!studentId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const data = await api.get(
          `/api/students/${encodeURIComponent(studentId)}/exam-admit-cards`
        );
        if (!cancelled) setCards(Array.isArray(data?.cards) ? data.cards : []);
      } catch (err: any) {
        if (!cancelled) {
          setCards([]);
          setError(err?.message || "Could not load your exam timetable.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [studentId]);

  const printCard = async (card: AdmitCard) => {
    if (!studentId || !card.code || !card.seatNumber) return;
    setPrinting(card.allocationId);
    try {
      const blob = await generateAdmitCardPdf(
        [
          {
            id: card.allocationId,
            studentId,
            studentName: studentName || "Student",
            seatNumber: card.seatNumber,
            venueName: card.venueName || "Venue",
            code: card.code,
            issuedAt: card.issuedAt,
          },
        ],
        {
          schoolName: school?.name || "",
          examTitle: card.examTitle,
          startsAt: card.startAt || new Date(),
          endsAt: card.endAt || new Date(),
        }
      );
      await downloadPdf({
        filename: `${card.examTitle.replace(/[^a-z0-9_-]+/gi, "-")}-admit-card.pdf`,
        source: { kind: "blob", blob },
      });
    } catch (err: any) {
      setError(err?.message || "Could not print the admit card.");
    } finally {
      setPrinting(null);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6">
      <div>
        <Link
          to={`/${slug}/online-exams`}
          className="mb-2 inline-flex items-center gap-2 text-sm font-medium text-slate-500 hover:text-indigo-600"
        >
          <ArrowLeft className="h-4 w-4" /> Back to online exams
        </Link>
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
          My exam timetable
        </h1>
        <p className="font-medium text-slate-500">
          Your sittings, venues, seats and admit cards in one place.
        </p>
      </div>

      {isParent && children.length > 1 && (
        <label className="block max-w-sm">
          <span className="mb-1 block text-xs font-bold uppercase tracking-wider text-slate-500">
            Child
          </span>
          <select
            value={studentId || ""}
            onChange={(event) => {
              const id = event.target.value;
              setStudentId(id);
              setStudentName(children.find((child) => child.id === id)?.name || "");
            }}
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium"
          >
            {children.map((child) => (
              <option key={child.id} value={child.id}>
                {child.name}
              </option>
            ))}
          </select>
        </label>
      )}

      {error && (
        <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
          {error}
        </p>
      )}

      {loading ? (
        <div className="flex items-center gap-2 py-10 text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin" /> Loading your timetable…
        </div>
      ) : !studentId ? (
        <p className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
          No student is linked to this account yet.
        </p>
      ) : cards.length === 0 ? (
        <p className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
          No exam sittings are scheduled for you yet.
        </p>
      ) : (
        <ul className="space-y-3">
          {cards.map((card) => {
            const badge = cardStatus(card);
            return (
              <li
                key={card.allocationId}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 font-extrabold text-slate-900">
                      <Ticket className="h-4 w-4 text-indigo-500" /> {card.examTitle}
                    </p>
                    <p className="mt-1 flex items-center gap-2 text-sm text-slate-600">
                      <CalendarDays className="h-4 w-4 text-slate-400" /> {formatWhen(card)}
                    </p>
                    <p className="mt-1 flex items-center gap-2 text-sm text-slate-600">
                      <MapPin className="h-4 w-4 text-slate-400" />
                      {card.venueName || "Venue not assigned"}
                      {card.seatNumber ? ` · Seat ${card.seatNumber}` : ""}
                    </p>
                    {card.code && card.codeUsable && (
                      <p className="mt-2 font-mono text-xs text-slate-500">
                        Check-in code: <span className="font-bold text-slate-800">{card.code}</span>
                      </p>
                    )}
                    {card.supersededByCode && (
                      <p className="mt-1 text-xs text-amber-700">
                        Replaced by a newer issue; print the current card for check-in.
                      </p>
                    )}
                    {card.issuedAt && (
                      <p className="mt-1 text-[11px] text-slate-400">
                        Issued {new Date(card.issuedAt).toLocaleString()}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${badge.tone}`}>
                      {badge.label}
                    </span>
                    {card.code && card.seatNumber && (
                      <button
                        type="button"
                        onClick={() => void printCard(card)}
                        disabled={printing === card.allocationId}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        {printing === card.allocationId ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Download className="h-3.5 w-3.5" />
                        )}
                        Admit card
                      </button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

import React from "react";
import { useTranslation } from "react-i18next";
import { PenLine } from "lucide-react";
import {
  getOfficialSignatureUrl,
} from "../../../lib/userSignature";
import type {
  DocumentSignatories,
  DocumentSignatorySlot,
  StaffSignatureRef,
} from "../../../lib/documentSignatories";
import { SignaturePadCard } from "../../../components/SignaturePadCard";

const SIGNEE_ROWS: Array<{
  slot: Extract<DocumentSignatorySlot, "gradeSheetVp" | "gradeSheetGm">;
  labelKey: string;
}> = [
  { slot: "gradeSheetVp", labelKey: "gradeSheetSigneesVp" },
  { slot: "gradeSheetGm", labelKey: "gradeSheetSigneesGm" },
];

type Props = {
  documentSignatories: DocumentSignatories;
  setDocumentSignatories: (next: DocumentSignatories) => void;
  staff: StaffSignatureRef[];
  canEditStaffSignatures?: boolean;
  onSaveStaffSignature?: (userId: string, signatureUrl: string | null) => Promise<void>;
};

/**
 * Grade sheet sign-off pickers. The chosen staff signs the sheet; if no
 * signature is on file it can be drawn or uploaded here (saved to that staff
 * user's official signature immediately, without waiting for the page Save).
 */
export function GradeSheetSigneesCard({
  documentSignatories,
  setDocumentSignatories,
  staff,
  canEditStaffSignatures = false,
  onSaveStaffSignature,
}: Props) {
  const { t } = useTranslation(["pages", "common"]);
  const [editorSlot, setEditorSlot] = React.useState<string | null>(null);
  const [error, setError] = React.useState("");

  const setSlotUser = (slot: DocumentSignatorySlot, userId: string) => {
    const next = { ...documentSignatories };
    if (!userId) delete next[slot];
    else next[slot] = { userId };
    setDocumentSignatories(next);
    setEditorSlot(null);
    setError("");
  };

  return (
    <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4 space-y-4">
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
          {t("pages:settings.gradeSheetSigneesTitle")}
        </p>
        <p className="mt-1 text-sm text-slate-500">
          {t("pages:settings.gradeSheetSigneesHint")}
        </p>
      </div>

      {SIGNEE_ROWS.map(({ slot, labelKey }) => {
        const selectedId = documentSignatories[slot]?.userId || "";
        const selected = staff.find((member) => member.id === selectedId);
        const previewUrl = getOfficialSignatureUrl(selected);
        const editorOpen = editorSlot === slot && Boolean(selectedId);
        return (
          <div
            key={slot}
            className="space-y-3 rounded-xl border border-slate-100 bg-white p-3"
          >
            <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[1fr_auto]">
              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-slate-500">
                  {t(`pages:settings.${labelKey}`)}
                </span>
                <select
                  value={selectedId}
                  onChange={(event) => setSlotUser(slot, event.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40"
                >
                  <option value="">
                    {t("pages:settings.documentSignaturesNone")}
                  </option>
                  {staff.map((member) => {
                    const hasSignature = Boolean(getOfficialSignatureUrl(member));
                    return (
                      <option key={member.id} value={member.id}>
                        {member.name}
                        {member.role ? ` (${member.role})` : ""}
                        {hasSignature
                          ? ""
                          : ` — ${t("pages:settings.documentSignaturesNoFile")}`}
                      </option>
                    );
                  })}
                </select>
              </label>
              <div className="flex h-14 w-36 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-white">
                {previewUrl ? (
                  <img
                    src={previewUrl}
                    alt=""
                    className="max-h-12 max-w-[8rem] object-contain"
                  />
                ) : (
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    {t("pages:settings.documentSignaturesBlank")}
                  </span>
                )}
              </div>
            </div>

            {selectedId && !previewUrl ? (
              canEditStaffSignatures && onSaveStaffSignature ? (
                <button
                  type="button"
                  onClick={() => {
                    setEditorSlot(editorOpen ? null : slot);
                    setError("");
                  }}
                  className="inline-flex items-center gap-2 rounded-xl border border-indigo-100 bg-indigo-50 px-4 py-2 text-sm font-bold text-indigo-700 hover:bg-indigo-100"
                >
                  <PenLine className="h-4 w-4" />
                  {editorOpen
                    ? t("pages:settings.gradeSheetSigneesClose")
                    : t("pages:settings.gradeSheetSigneesAdd")}
                </button>
              ) : (
                <p className="text-xs font-semibold text-amber-700">
                  {t("pages:settings.gradeSheetSigneesReadOnly")}
                </p>
              )
            ) : null}

            {editorOpen && selectedId ? (
              <SignaturePadCard
                signatureUrl={previewUrl}
                onError={setError}
                onSave={async (dataUrl) => {
                  if (!onSaveStaffSignature) return;
                  await onSaveStaffSignature(selectedId, dataUrl);
                  setEditorSlot(null);
                  setError("");
                }}
              />
            ) : null}
          </div>
        );
      })}

      {error ? (
        <p role="alert" className="text-xs font-semibold text-rose-600">
          {error}
        </p>
      ) : null}
    </div>
  );
}

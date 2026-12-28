import React from "react";
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";
import {
  Award,
  Check,
  Eye,
  GraduationCap,
  Image as ImageIcon,
  Search,
  Trash2,
} from "lucide-react";
import {
  CERTIFICATE_TEMPLATES,
  resolveCertificateTemplateKey,
  type CertificateDefaults,
} from "../../certificates";
import { TextField } from "../../../components/ui";
import type { StaffSignatureRef } from "../../../lib/documentSignatories";

type Props = {
  schoolId?: string;
  accessToken?: string | null;
  certificateTemplate: string;
  certificateDefaults: CertificateDefaults;
  staff: StaffSignatureRef[];
  saving: boolean;
  setCertificateTemplate: (id: string) => void;
  setCertificateDefaults: React.Dispatch<React.SetStateAction<CertificateDefaults>>;
  setPreviewType: (t: "GRADE" | "REPORT" | "TRANSCRIPT" | "CERT" | "RECEIPT") => void;
  setPreviewTemplate: (id: string | null) => void;
  onSave: () => void;
};

function CertificatePick({
  selected,
  onSelect,
  onPreview,
}: {
  selected: string;
  onSelect: (id: string) => void;
  onPreview: (id: string) => void;
}) {
  const { t } = useTranslation("common");
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      {CERTIFICATE_TEMPLATES.map((template) => {
        const key = template.id;
        const active = resolveCertificateTemplateKey(selected) === key;
        return (
          <div
            key={template.id}
            role="button"
            aria-pressed={active}
            tabIndex={0}
            onClick={() => onSelect(key)}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return;
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onSelect(key);
              }
            }}
            className={`p-4 rounded-2xl border-2 text-start cursor-pointer transition-colors ${
              active
                ? "border-indigo-600 bg-indigo-50/50"
                : "border-slate-100 bg-white hover:border-slate-200"
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  active ? "bg-indigo-600 text-white" : "bg-slate-50 text-slate-400"
                }`}
              >
                <GraduationCap className="w-5 h-5" />
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onPreview(key);
                }}
                className="p-2 rounded-xl border border-slate-200 text-slate-400 hover:text-indigo-600 hover:border-indigo-200 bg-white"
                title={t("preview")}
              >
                <Eye className="w-4 h-4" />
              </button>
            </div>
            <h4 className="text-sm font-extrabold tracking-tight text-slate-900 mt-3">
              {template.name}
            </h4>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              {template.description}
            </p>
            {active && (
              <p className="mt-3 flex items-center gap-1 text-xs font-bold uppercase tracking-wider text-indigo-600">
                <Check className="w-3.5 h-3.5" /> {t("selected")}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function CertificateSettingsTab({
  schoolId,
  accessToken,
  certificateTemplate,
  certificateDefaults,
  staff,
  saving,
  setCertificateTemplate,
  setCertificateDefaults,
  setPreviewType,
  setPreviewTemplate,
  onSave,
}: Props) {
  const { t } = useTranslation(["pages", "common"]);
  const [students, setStudents] = React.useState<any[]>([]);
  const [search, setSearch] = React.useState("");
  const [watermarkError, setWatermarkError] = React.useState("");

  React.useEffect(() => {
    let cancelled = false;
    if (!schoolId) return;
    void (async () => {
      try {
        const res = await fetch(`/api/schools/${schoolId}/students`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled) setStudents(Array.isArray(data) ? data : []);
      } catch {
        if (!cancelled) setStudents([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [schoolId, accessToken]);

  const selectedIds = React.useMemo(
    () => new Set(certificateDefaults.certificateRoster.studentIds),
    [certificateDefaults.certificateRoster.studentIds]
  );
  const filtered = students.filter((student) => {
    const q = search.trim().toLowerCase();
    return (
      !q ||
      String(student.name || "").toLowerCase().includes(q) ||
      String(student.email || "").toLowerCase().includes(q)
    );
  });

  const patchDefaults = (patch: Partial<CertificateDefaults>) =>
    setCertificateDefaults((prev) => ({ ...prev, ...patch }));

  const toggleStudent = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    patchDefaults({
      certificateRoster: {
        ...certificateDefaults.certificateRoster,
        studentIds: [...next],
      },
    });
  };

  const setSlot = (slot: "sig1" | "sig2", userId: string) => {
    const prefix = slot === "sig1" ? "sig1" : "sig2";
    setCertificateDefaults((prev) => {
      const currentName = (prev as any)[`${prefix}Name`] || "";
      const user = userId ? staff.find((s) => s.id === userId) : undefined;
      // Keep a custom name if one is already entered; only fill a blank name
      // from the selected staff member (mirrors the old Appearance behavior).
      const nextName = userId ? currentName || user?.name || "" : "";
      return {
        ...prev,
        [`${prefix}UserId`]: userId,
        [`${prefix}Name`]: nextName,
      } as CertificateDefaults;
    });
  };

  const handleWatermarkChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setWatermarkError(t("pages:settings.certificateWatermarkNotImage"));
      return;
    }
    if (file.size > 1024 * 1024) {
      setWatermarkError(t("pages:settings.certificateWatermarkTooLarge"));
      return;
    }
    setWatermarkError("");
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === "string") {
        patchDefaults({ watermarkUrl: reader.result });
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="space-y-6"
    >
      <div>
        <h2 className="text-lg font-extrabold tracking-tight text-slate-900">
          {t("pages:settings.certificateSettingsTitle")}
        </h2>
        <p className="text-sm text-slate-500 mt-1">
          {t("pages:settings.certificateSettingsHint")}
        </p>
      </div>

      <section className="space-y-4 rounded-2xl border border-slate-100 bg-white p-6">
        <h3 className="text-sm font-extrabold tracking-tight text-slate-900 flex items-center gap-2">
          <GraduationCap className="w-4 h-4 text-indigo-600" />
          {t("pages:settings.certificateTemplate")}
        </h3>
        <p className="text-sm text-slate-500">
          {t("pages:settings.certificateTemplateHint")}
        </p>
        <CertificatePick
          selected={certificateTemplate}
          onSelect={setCertificateTemplate}
          onPreview={(id) => {
            setPreviewType("CERT");
            setPreviewTemplate(id);
          }}
        />
      </section>

      <section className="space-y-4 rounded-2xl border border-slate-100 bg-white p-6">
        <h3 className="text-sm font-extrabold tracking-tight text-slate-900 flex items-center gap-2">
          <Award className="w-4 h-4 text-indigo-600" />
          {t("pages:settings.certificateWordingTitle")}
        </h3>
        <p className="text-xs text-slate-500">
          {t("pages:settings.certificateWordingHint")}
        </p>
        <div className="grid gap-4 md:grid-cols-2">
          <TextField
            label={t("pages:settings.certificateIdPrefix")}
            value={certificateDefaults.certificateIdPrefix}
            onChange={(e) => patchDefaults({ certificateIdPrefix: e.target.value })}
          />
          <TextField
            label={t("pages:settings.certificateIssueDateDefault")}
            value={certificateDefaults.issueDateDefault}
            onChange={(e) => patchDefaults({ issueDateDefault: e.target.value })}
          />
          <TextField
            label={t("pages:settings.certificateAcademicYearDefault")}
            value={certificateDefaults.academicYearDefault}
            onChange={(e) => patchDefaults({ academicYearDefault: e.target.value })}
          />
        </div>
        <div className="grid gap-4">
          <TextField
            label={t("pages:settings.certificateTitleField")}
            value={certificateDefaults.title}
            onChange={(e) => patchDefaults({ title: e.target.value })}
          />
          <TextField
            label={t("pages:settings.certificateLeadIn")}
            value={certificateDefaults.leadIn}
            onChange={(e) => patchDefaults({ leadIn: e.target.value })}
          />
          <label className="space-y-1.5">
            <span className="text-xs font-bold text-slate-500">
              {t("pages:settings.certificateBody")}
            </span>
            <textarea
              value={certificateDefaults.body}
              onChange={(e) => patchDefaults({ body: e.target.value })}
              rows={3}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900"
            />
          </label>
        </div>
      </section>

      <section className="space-y-4 rounded-2xl border border-slate-100 bg-white p-6">
        <h3 className="text-sm font-extrabold tracking-tight text-slate-900 flex items-center gap-2">
          <ImageIcon className="w-4 h-4 text-indigo-600" />
          {t("pages:settings.certificateWatermarkTitle")}
        </h3>
        <p className="text-xs text-slate-500">
          {t("pages:settings.certificateWatermarkHint")}
        </p>
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex h-28 w-44 items-center justify-center overflow-hidden rounded-xl border border-dashed border-slate-200 bg-slate-50 p-2">
            {certificateDefaults.watermarkUrl ? (
              <img
                src={certificateDefaults.watermarkUrl}
                alt=""
                className="max-h-full max-w-full object-contain"
              />
            ) : (
              <span className="px-3 text-center text-xs text-slate-400">
                {t("pages:settings.certificateWatermarkNone")}
              </span>
            )}
          </div>
          <div className="flex flex-col gap-2">
            <label className="inline-flex cursor-pointer items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50">
              <ImageIcon className="me-2 h-4 w-4" />
              {t("pages:settings.certificateWatermarkChoose")}
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleWatermarkChange}
              />
            </label>
            {certificateDefaults.watermarkUrl ? (
              <button
                type="button"
                onClick={() => {
                  setWatermarkError("");
                  patchDefaults({ watermarkUrl: "" });
                }}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-rose-100 bg-rose-50 px-4 py-2.5 text-sm font-bold text-rose-600 hover:bg-rose-100"
              >
                <Trash2 className="h-4 w-4" />
                {t("pages:settings.certificateWatermarkRemove")}
              </button>
            ) : null}
          </div>
        </div>
        {watermarkError ? (
          <p className="text-xs font-semibold text-rose-600">{watermarkError}</p>
        ) : null}
      </section>

      <section className="space-y-4 rounded-2xl border border-slate-100 bg-white p-6">
        <h3 className="text-sm font-extrabold tracking-tight text-slate-900 flex items-center gap-2">
          <GraduationCap className="w-4 h-4 text-indigo-600" />
          {t("pages:settings.certificateDefaultsTitle")}
        </h3>
        <p className="text-xs text-slate-500">
          {t("pages:settings.certificateDefaultsHint")}
        </p>
        <p className="text-xs text-slate-500">
          {t("pages:settings.certificateSignatoriesFallbackHint")}
        </p>
        <div className="grid gap-4 md:grid-cols-2">
          {(["sig1", "sig2"] as const).map((slot) => {
            const prefix = slot === "sig1" ? "sig1" : "sig2";
            const userId =
              (certificateDefaults as any)[`${prefix}UserId`] || "";
            const name = (certificateDefaults as any)[`${prefix}Name`] || "";
            const title = (certificateDefaults as any)[`${prefix}Title`] || "";
            return (
              <div key={slot} className="space-y-3 rounded-xl border border-slate-100 p-4">
                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-slate-500">
                    {t(`pages:certificates.${slot}Staff`)}
                  </span>
                  <select
                    value={userId}
                    onChange={(e) => setSlot(slot, e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900"
                  >
                    <option value="">—</option>
                    {staff.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                        {s.role ? ` (${s.role})` : ""}
                      </option>
                    ))}
                  </select>
                </label>
                <TextField
                  label={t(`pages:certificates.${slot}Name`)}
                  value={name}
                  onChange={(e) =>
                    patchDefaults({ [`${prefix}Name`]: e.target.value } as Partial<CertificateDefaults>)
                  }
                />
                <TextField
                  label={t(`pages:certificates.${slot}Title`)}
                  value={title}
                  onChange={(e) =>
                    patchDefaults({ [`${prefix}Title`]: e.target.value } as Partial<CertificateDefaults>)
                  }
                />
              </div>
            );
          })}
        </div>
      </section>

      <section className="space-y-4 rounded-2xl border border-slate-100 bg-white p-6">
        <div>
          <h3 className="text-sm font-extrabold tracking-tight text-slate-900">
            {t("pages:settings.certificateRosterTitle")}
          </h3>
          <p className="text-xs text-slate-500 mt-1">
            {t("pages:settings.certificateRosterHint")}
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={certificateDefaults.certificateRoster.enabled}
            onChange={(e) =>
              patchDefaults({
                certificateRoster: {
                  ...certificateDefaults.certificateRoster,
                  enabled: e.target.checked,
                },
              })
            }
          />
          {t("pages:settings.certificateRosterEnabled")}
        </label>
        <div className="relative">
          <Search className="absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("pages:settings.certificateRosterSearch")}
            className="w-full rounded-xl border border-slate-200 bg-white py-2.5 ps-10 pe-3 text-sm text-slate-900"
          />
        </div>
        <div className="flex items-center justify-between">
          <p className="text-xs font-bold text-slate-500">
            {t("pages:settings.certificateRosterCount", {
              count: selectedIds.size,
            })}
          </p>
          <button
            type="button"
            onClick={() =>
              patchDefaults({
                certificateRoster: {
                  ...certificateDefaults.certificateRoster,
                  studentIds: [],
                },
              })
            }
            className="text-xs font-bold text-indigo-600"
          >
            {t("pages:settings.certificateRosterClear")}
          </button>
        </div>
        <div className="max-h-72 space-y-1 overflow-y-auto rounded-2xl border border-slate-100 bg-slate-50 p-2">
          {filtered.length === 0 ? (
            <p className="p-4 text-sm text-slate-500">
              {t("pages:settings.certificateRosterEmpty")}
            </p>
          ) : (
            filtered.map((student) => (
              <label
                key={student.id}
                className="flex items-center gap-3 rounded-xl bg-white px-3 py-2 text-sm text-slate-800"
              >
                <input
                  type="checkbox"
                  checked={selectedIds.has(student.id)}
                  onChange={() => toggleStudent(student.id)}
                />
                <span className="min-w-0">
                  <span className="block font-bold truncate">{student.name}</span>
                  <span className="block text-xs text-slate-500 truncate">
                    {student.email || student.classLabel || "—"}
                  </span>
                </span>
              </label>
            ))
          )}
        </div>
      </section>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={onSave}
          disabled={saving}
          className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-60"
        >
          {saving ? t("common:loading") : t("common:save")}
        </button>
      </div>
    </motion.div>
  );
}

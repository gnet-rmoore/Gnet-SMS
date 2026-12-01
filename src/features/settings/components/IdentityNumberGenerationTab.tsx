import React from "react";
import { motion } from "motion/react";
import { Hash, Save, RefreshCw, HelpCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../components/ui/Button";
import {
  formatIdentityNumber,
  parseIdentityNumberRules,
  validateIdentityNumberRules,
  type IdentityNumberKind,
  type IdentityNumberRule,
  type IdentityNumberRules,
  type IdentityNumberRulesStatus,
} from "../../../lib/identityNumberGeneration";

type Props = {
  rules: IdentityNumberRules;
  setRules: (rules: IdentityNumberRules) => void;
  status: IdentityNumberRulesStatus | null;
  statusLoading: boolean;
  saving: boolean;
  onSave: () => void;
  onRefreshStatus: () => void;
};

export function IdentityNumberGenerationTab({
  rules,
  setRules,
  status,
  statusLoading,
  saving,
  onSave,
  onRefreshStatus,
}: Props) {
  const { t } = useTranslation(["pages", "common"]);
  const s = (key: string) => t(`settings.identityNumberTab.${key}`);

  const [showHelp, setShowHelp] = React.useState(false);

  const normalizedRules = parseIdentityNumberRules(rules);
  const error = validateIdentityNumberRules(normalizedRules);
  const ruleKey = (kind: IdentityNumberKind) => (kind === "STUDENT" ? "student" : "staff");

  const patchRule = (kind: IdentityNumberKind, partial: Partial<IdentityNumberRule>) => {
    const key = ruleKey(kind);
    setRules({ ...normalizedRules, [key]: { ...normalizedRules[key], ...partial } });
  };

  const renderRuleCard = (kind: IdentityNumberKind) => {
    const key = ruleKey(kind);
    const rule = normalizedRules[key];
    const counter = status?.counters?.[kind];
    const preview = formatIdentityNumber(rule, counter?.nextValue ?? rule.start);
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-extrabold tracking-tight text-slate-900">
            {s(kind === "STUDENT" ? "studentTitle" : "staffTitle")}
          </h3>
          <span className="rounded-lg bg-indigo-50 px-2.5 py-1 font-mono text-xs font-bold text-indigo-700">
            {preview}
          </span>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          {s(kind === "STUDENT" ? "studentHint" : "staffHint")}
        </p>
        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <label className="block">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              {s("prefix")}
            </span>
            <input
              value={rule.prefix}
              maxLength={8}
              onChange={(event) =>
                patchRule(kind, { prefix: event.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "") })
              }
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-sm uppercase outline-none focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15"
            />
          </label>
          <label className="block">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              {s("start")}
            </span>
            <input
              type="number"
              min={1}
              max={2000000000}
              value={rule.start}
              onChange={(event) =>
                patchRule(kind, {
                  start: Math.min(2_000_000_000, Math.max(1, Number(event.target.value) || 1)),
                })
              }
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-sm outline-none focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15"
            />
          </label>
          <label className="block">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              {s("step")}
            </span>
            <input
              type="number"
              min={1}
              max={100}
              value={rule.step}
              onChange={(event) =>
                patchRule(kind, {
                  step: Math.min(100, Math.max(1, Number(event.target.value) || 1)),
                })
              }
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-sm outline-none focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15"
            />
          </label>
          <label className="block">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              {s("padding")}
            </span>
            <input
              type="number"
              min={0}
              max={10}
              value={rule.padding}
              onChange={(event) =>
                patchRule(kind, {
                  padding: Math.min(10, Math.max(0, Number(event.target.value) || 0)),
                })
              }
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-sm outline-none focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15"
            />
          </label>
          <label className="block">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              {s("suffix")}
            </span>
            <input
              value={rule.suffix}
              maxLength={8}
              onChange={(event) =>
                patchRule(kind, { suffix: event.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "") })
              }
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-sm uppercase outline-none focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15"
            />
          </label>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-500">
          <span>
            {s("nextId")}: <strong className="font-mono text-slate-800">{preview}</strong>
          </span>
          <span>
            {s("lastIssued")}:{" "}
            <strong className="font-mono text-slate-800">{counter?.lastIssued || s("never")}</strong>
          </span>
          {counter?.previewOnly && <span>{s("previewOnly")}</span>}
        </div>
      </div>
    );
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="space-y-8"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-extrabold tracking-tight text-slate-900">
            <Hash className="h-5 w-5 text-indigo-600" />
            {s("title")}
          </h2>
          <p className="mt-1 text-sm text-slate-500">{s("subtitle")}</p>
        </div>
        <button
          type="button"
          disabled={statusLoading}
          onClick={onRefreshStatus}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${statusLoading ? "animate-spin" : ""}`} />
          {s("refresh")}
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          {s(error)}
        </div>
      )}

      <div className="space-y-5">
        {renderRuleCard("STUDENT")}
        {renderRuleCard("STAFF")}
      </div>

      <div className="border-t border-slate-100 pt-4 text-xs text-slate-500">
        <p>{s("immutableHint")}</p>
        <p className="mt-1">{s("counterHint")}</p>
      </div>

      <div className="space-y-3 border-t border-slate-100 pt-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            onClick={() => setShowHelp(!showHelp)}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2"
            aria-label={showHelp ? t("pages:bulkImport.helpClose") : t("pages:bulkImport.helpOpen")}
            aria-expanded={showHelp}
          >
            <HelpCircle className="h-4 w-4" />
            {showHelp ? s("helpClose") : s("helpOpen")}
          </button>
          <Button
            variant="primary"
            loading={saving}
            disabled={Boolean(error) || statusLoading}
            onClick={onSave}
            className="w-full sm:w-auto"
          >
            {!saving && <Save className="h-4 w-4" aria-hidden="true" />}
            {saving ? t("common:saving") : t("common:saveChanges")}
          </Button>
        </div>
        {showHelp && (
          <div className="mt-3 max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex items-center justify-between gap-2 mb-6">
              <h3 className="text-sm font-medium text-slate-900">{t("pages:identityNumberTab.helpTitle")}</h3>
              <button
                type="button"
                onClick={() => setShowHelp(false)}
                className="text-sm text-slate-500 underline underline-offset-2 cursor-pointer"
                aria-label={t("pages:bulkImport.helpClose")}
              >
                <HelpCircle className="h-4 w-4 shrink-0" />
              </button>
            </div>
            <div className="space-y-4 text-sm text-slate-700">
              <div>
                <p className="font-bold text-slate-900">{t("pages:identityNumberTab.helpPrefix")}:</p>
                <p>{t("pages:identityNumberTab.helpPrefixDesc")}</p>
              </div>
              <div>
                <p className="font-bold text-slate-900">{t("pages:identityNumberTab.helpStart")}:</p>
                <p>{t("pages:identityNumberTab.helpStartDesc")}</p>
              </div>
              <div>
                <p className="font-bold text-slate-900">{t("pages:identityNumberTab.helpStep")}:</p>
                <p>{t("pages:identityNumberTab.helpStepDesc")}</p>
              </div>
              <div>
                <p className="font-bold text-slate-900">{t("pages:identityNumberTab.helpPadding")}:</p>
                <p>{t("pages:identityNumberTab.helpPaddingDesc")}</p>
              </div>
              <div>
                <p className="font-bold text-slate-900">{t("pages:identityNumberTab.helpSuffix")}:</p>
                <p>{t("pages:identityNumberTab.helpSuffixDesc")}</p>
              </div>
            </div>
          </div>
        )}
      </div>
    </motion.div>
  );
}

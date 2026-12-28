import React from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { motion, AnimatePresence } from "motion/react";
import {
  Bell,
  Mail,
  School as SchoolIcon,
  Palette,
  Award,
  MapPin,
  Phone,
  Shield,
  Globe,
  Hash,
  CreditCard,
  Key,
  CalendarDays,
  ScrollText,
} from "lucide-react";
import { useAuthStore } from "../../store/authStore";
import { useSettingsQuery } from "./hooks/useSettingsQuery";
import { settingsApi } from "./api";
import { GradeLegendModal } from "./components/GradeLegendModal";
import { TemplatePreviewModal } from "./components/TemplatePreviewModal";
import { AppearanceSettingsTab } from "./components/AppearanceSettingsTab";
import { CertificateSettingsTab } from "./components/CertificateSettingsTab";
import {
  GradingSettingsTab,
  type GradeLegend,
  type GradeScale,
  type StreamSummary,
} from "./components/GradingSettingsTab";
import {
  DEFAULT_GRADEBOOK_DOCUMENT,
  parseGradebookDocument,
  type GradebookDocument,
} from "../../lib/gradebookConfig";
import {
  AttendancePayrollSettingsCard,
  type AttendancePayrollRulesForm,
} from "./components/AttendancePayrollSettingsCard";
import {
  LeavePoliciesSettingsCard,
  type LeavePolicyRow,
} from "./components/LeavePoliciesSettingsCard";
import { staffService } from "../../services/staffService";
import { api } from "../../services/api";
import { SecuritySettingsTab, type SecurityPolicyForm } from "./components/SecuritySettingsTab";
import { useCustomRoles } from "../../hooks/useCustomRoles";
import { CUSTOM_ROLE_VALUE_PREFIX } from "../../lib/roleAccess";
import { DEFAULT_GRADE_COLORS, normalizeGradeColor } from "../../lib/gradeLegend";
import { IdentityNumberGenerationTab } from "./components/IdentityNumberGenerationTab";
import {
  DEFAULT_IDENTITY_NUMBER_RULES,
  parseIdentityNumberRules,
  type IdentityNumberRules,
  type IdentityNumberRulesStatus,
} from "../../lib/identityNumberGeneration";
import { ApiKeysSettingsCard } from "./components/ApiKeysSettingsCard";
import { NotificationsSettingsTab } from "./components/NotificationsSettingsTab";
import { SchoolYearSettingsTab } from "./components/SchoolYearSettingsTab";
import {
  SubscriptionSettingsTab,
  type SchoolSubscription,
} from "./components/SubscriptionSettingsTab";
import { SettingsChrome } from "./components/SettingsChrome";
import { CountryTimezoneFields } from "../../components/CountryTimezoneFields";
import {
  DEFAULT_COUNTRY,
  resolveCountryName,
  resolveTimezoneForCountry,
} from "../../lib/countryTimezones";
import { confirmAction } from "../../lib/swal";
import { PageToast, usePageToast } from "../academics-shared/PageToast";
import {
  cardShell,
  fieldInput,
  fieldLabel,
} from "../academics-shared/FeatureModalShell";
import {
  defaultNotificationPrefs,
  mergeNotificationPrefsFromApi,
  type NotificationPrefRow,
} from "../../lib/notificationPrefs";
import { applySchoolBrandToDocument, APP_BRAND_DEFAULT } from "../../lib/brandPalette";
import { useTranslation } from "react-i18next";
import { LanguageSelect } from "../../i18n/LanguageSelect";
import { DEFAULT_LOCALE, normalizeLocale, type AppLocale } from "../../i18n";
import {
  DEFAULT_GRADE_SHEET_PERIOD_SETTINGS,
  DEFAULT_WATERMARK_OPACITY_PCT,
  DEFAULT_WATERMARK_SIZE_PCT,
  deriveGradeSheetPeriodSettings,
  parseGradeSheetPeriodSettings,
  parseTemplateCustomizations,
  resolveGradeSheetTemplateKey,
  resolveTemplateCustomization,
  serializeGradeSheetPeriodSettings,
  serializeTemplateCustomizations,
  type GradeSheetPeriodSettings,
  type TemplateCustomizations,
  type TemplateWatermarkCustomization,
} from "../gradesheets";
import {
  DEFAULT_TRANSCRIPT_TEMPLATE,
  resolveSelectableTranscriptTemplateKey,
} from "../transcripts/api";
import {
  parseReceiptTemplatesFromSchool,
  receiptTemplatesPatchForRole,
  receiptTypesForRole,
  type ReceiptTemplateId,
  type ReceiptTypeKey,
  type ReceiptTemplatesByType,
} from "../receipts/registry";
import {
  DEFAULT_CERTIFICATE_DEFAULTS,
  parseCertificateDefaults,
  resolveCertificateTemplateKey,
  type CertificateDefaults,
} from "../certificates";
import {
  parseDocumentSignatories,
  type DocumentSignatories,
  type StaffSignatureRef,
} from "../../lib/documentSignatories";
import { hasEntitlement } from "../../lib/entitlements";
import { hasCapabilityOrRole } from "../../lib/capabilities";

const DEFAULT_BRAND = APP_BRAND_DEFAULT;

const DEFAULT_SECURITY: SecurityPolicyForm = {
  passwordMinLength: 10,
  requireStrongPassword: false,
  sessionIdleMinutes: 0,
  forcePasswordChangeDays: 0,
  mfaMode: "OFF",
  mfaRequiredRoles: [],
  allowSmsMfa: false,
  requireSecondGradeConfirm: true,
};

const TAB_IDS = [
  "GENERAL",
  "APPEARANCE",
  "CERTIFICATES",
  "GRADING",
  "SCHOOL_YEAR",
  "SECURITY",
  "API_KEYS",
  "IDENTITY_NUMBERS",
  "NOTIFICATIONS",
  "PLAN",
] as const;

type TabId = (typeof TAB_IDS)[number];

function parseTab(
  raw: string | null,
  receiptTemplateOnly = false,
  certificateOnly = false
): TabId {
  const u = (raw || "").toUpperCase();
  if ((TAB_IDS as readonly string[]).includes(u)) return u as TabId;
  if (certificateOnly) return "CERTIFICATES";
  return receiptTemplateOnly ? "APPEARANCE" : "GENERAL";
}

const DEFAULT_SCALES: GradeScale[] = [
  { minScore: 90, maxScore: 100, gradeLetter: "A", gpaPoints: 4.0, remark: "Excellent" },
  { minScore: 80, maxScore: 89, gradeLetter: "B", gpaPoints: 3.0, remark: "Very Good" },
  { minScore: 70, maxScore: 79, gradeLetter: "C", gpaPoints: 2.0, remark: "Good" },
  { minScore: 60, maxScore: 69, gradeLetter: "D", gpaPoints: 1.0, remark: "Pass" },
  { minScore: 0, maxScore: 59, gradeLetter: "F", gpaPoints: 0.0, remark: "Fail" },
];

export const Settings = () => {
  const { t } = useTranslation(["pages", "common"]);
  const { slug } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { school, setSchool, user, accessToken, entitlements, capabilities, updateUser } =
    useAuthStore();
  const { activeCustomRoles } = useCustomRoles();
  const {
    schoolData,
    gradeLegends,
    calendar,
    loading,
    invalidate: refetchSettings,
    refetchAll,
  } = useSettingsQuery();

  const { toast, showToast } = usePageToast();

  const canManageFullSettings = ["SCHOOL_ADMIN", "IT_ADMIN"].includes(user?.role || "");
  const canManageReceiptTemplate = ["SCHOOL_ADMIN", "IT_ADMIN", "PRINCIPAL", "REGISTRAR", "ACCOUNTANT"].includes(
    user?.role || ""
  );
  const canManageCertificates = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI"].includes(
    user?.role || ""
  );
  const canManageSchoolYear = ["SCHOOL_ADMIN", "PRINCIPAL"].includes(user?.role || "");
  const canManageGradePolicy = hasCapabilityOrRole(
    capabilities,
    "action.settings.grade_policy",
    ["SCHOOL_ADMIN"],
    user?.role
  );
  const receiptTemplateOnly = canManageReceiptTemplate && !canManageFullSettings;
  const certificateOnly =
    canManageCertificates && !canManageFullSettings && !canManageReceiptTemplate;

  const activeTab = parseTab(
    searchParams.get("tab"),
    receiptTemplateOnly,
    certificateOnly
  );
  const setActiveTab = (id: TabId) => {
    const next = new URLSearchParams(searchParams);
    if (id === "GENERAL") next.delete("tab");
    else next.set("tab", id);
    setSearchParams(next, { replace: true });
  };
  const tabsNavRef = React.useRef<HTMLElement | null>(null);
  const activeTabButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [refreshing, setRefreshing] = React.useState(false);
  const [subscription, setSubscription] = React.useState<SchoolSubscription | null>(null);
  const [subscriptionLoading, setSubscriptionLoading] = React.useState(false);
  const [subscriptionError, setSubscriptionError] = React.useState("");

  const [isLegendModalOpen, setIsLegendModalOpen] = React.useState(false);
  const [editingLegend, setEditingLegend] = React.useState<GradeLegend | null>(null);
  const [newLegendName, setNewLegendName] = React.useState("");
  const [newLegendCategory, setNewLegendCategory] = React.useState("CLASS");
  const [newScales, setNewScales] = React.useState<GradeScale[]>(DEFAULT_SCALES);
  const [newPassColor, setNewPassColor] = React.useState(DEFAULT_GRADE_COLORS.pass);
  const [newFailColor, setNewFailColor] = React.useState(DEFAULT_GRADE_COLORS.fail);
  const [gradingSubTab, setGradingSubTab] = React.useState<"SCALES" | "STRUCTURE">(
    "SCALES"
  );

  const [gradebookDocument, setGradebookDocument] = React.useState<GradebookDocument>(
    DEFAULT_GRADEBOOK_DOCUMENT
  );
  const [streamEnforcement, setStreamEnforcement] = React.useState(false);
  const [savedStreamEnforcement, setSavedStreamEnforcement] = React.useState(false);
  const [streamSummary, setStreamSummary] = React.useState<StreamSummary | null>(null);
  const [streamSummaryLoading, setStreamSummaryLoading] = React.useState(false);

  const [schoolName, setSchoolName] = React.useState("");
  const [contactEmail, setContactEmail] = React.useState("");
  const [contactPhone, setContactPhone] = React.useState("");
  const [address, setAddress] = React.useState("");
  const [country, setCountry] = React.useState(DEFAULT_COUNTRY);
  const [timezone, setTimezone] = React.useState("UTC");
  const [defaultLocale, setDefaultLocale] = React.useState<AppLocale>(DEFAULT_LOCALE);
  const [guideRequired, setGuideRequired] = React.useState(false);
  const [logoPreview, setLogoPreview] = React.useState<string | null>(null);
  const [gradeSheetTemplate, setGradeSheetTemplate] = React.useState("TEMPLATE_1");
  const [lessonPlanTemplate, setLessonPlanTemplate] = React.useState<"GNET_DEFAULT" | "STANDARD_5E" | "WEEKLY_GRID">("GNET_DEFAULT");
  const [gradeSheetPeriodSettings, setGradeSheetPeriodSettings] =
    React.useState<GradeSheetPeriodSettings>(DEFAULT_GRADE_SHEET_PERIOD_SETTINGS);
  // "Auto" = no explicit choice stored: columns follow the Academic Calendar.
  const [periodSettingsAuto, setPeriodSettingsAuto] = React.useState(true);
  const [periodSettingsDirty, setPeriodSettingsDirty] = React.useState(false);
  // Per-template appearance overrides (watermark transparency / size), keyed
  // by template id so every grade sheet template is customized independently.
  const [templateCustomizations, setTemplateCustomizations] =
    React.useState<TemplateCustomizations>({});
  // The Academic Calendar owns the assessment columns now: derive the grade
  // sheet setting from the shape instead of keeping a competing setting.
  const derivedGradeSheetPeriodSettings = React.useMemo(() => {
    const components = (calendar?.periods || []).flatMap(
      (period: any) => period.examComponents || []
    );
    return components.length
      ? deriveGradeSheetPeriodSettings(components)
      : gradeSheetPeriodSettings;
  }, [calendar, gradeSheetPeriodSettings]);
  const [reportCardTemplate, setReportCardTemplate] = React.useState("TEMPLATE_1");
  const [transcriptTemplate, setTranscriptTemplate] = React.useState<string>(DEFAULT_TRANSCRIPT_TEMPLATE);
  const [certificateTemplate, setCertificateTemplate] = React.useState("CERT_CLASSIC_BROWN");
  const [certificateDefaults, setCertificateDefaults] = React.useState<CertificateDefaults>({
    ...DEFAULT_CERTIFICATE_DEFAULTS,
  });
  const [documentSignatories, setDocumentSignatories] = React.useState<DocumentSignatories>({});
  const [staffForSignatures, setStaffForSignatures] = React.useState<StaffSignatureRef[]>([]);
  const [brandColor, setBrandColor] = React.useState(DEFAULT_BRAND);
  const [securityPolicy, setSecurityPolicy] =
    React.useState<SecurityPolicyForm>(DEFAULT_SECURITY);
  const [identityRules, setIdentityRules] = React.useState<IdentityNumberRules>(
    DEFAULT_IDENTITY_NUMBER_RULES
  );
  const [identityStatus, setIdentityStatus] = React.useState<IdentityNumberRulesStatus | null>(
    null
  );
  const [identityStatusLoading, setIdentityStatusLoading] = React.useState(false);
  const [notificationPrefs, setNotificationPrefs] = React.useState<NotificationPrefRow[]>(
    () => defaultNotificationPrefs()
  );
  const [pendingNotificationRemovals, setPendingNotificationRemovals] = React.useState<
    string[]
  >([]);
  const [attendanceRules, setAttendanceRules] = React.useState<AttendancePayrollRulesForm>({
    enabled: false,
    graceMinutes: 15,
    deductionPerMissingDay: 0,
    deductionPerLate: 0,
    blockNonInstructionalRollCall: true,
    publishRollCallToCalendar: true,
  });
  const [leavePolicies, setLeavePolicies] = React.useState<LeavePolicyRow[]>([]);
  const [previewTemplate, setPreviewTemplate] = React.useState<string | null>(null);
  const [previewType, setPreviewType] = React.useState<
    "GRADE" | "REPORT" | "TRANSCRIPT" | "CERT" | "RECEIPT"
  >("GRADE");
  const [previewReceiptType, setPreviewReceiptType] = React.useState<ReceiptTypeKey>("FEE_PAYMENT");
  const [receiptTemplates, setReceiptTemplates] = React.useState<ReceiptTemplatesByType>(() =>
    parseReceiptTemplatesFromSchool({})
  );

  // Watermark controls in the template preview edit only the previewed
  // template's entry, so every template stays independent.
  const previewCustomization = resolveTemplateCustomization(
    templateCustomizations,
    previewTemplate
  );
  const setPreviewWatermark = (patch: TemplateWatermarkCustomization) => {
    const key = String(previewTemplate || "").trim().toUpperCase();
    if (!key) return;
    setTemplateCustomizations((prev) =>
      parseTemplateCustomizations({
        ...prev,
        [key]: { ...resolveTemplateCustomization(prev, key), ...patch },
      })
    );
  };

  const canManageLeavePolicies = ["SCHOOL_ADMIN", "PRINCIPAL", "VPA"].includes(
    user?.role || ""
  );

  const receiptTypeKeys = React.useMemo(
    () => receiptTypesForRole(user?.role),
    [user?.role]
  );

  const syncFromSchool = React.useCallback((s: any) => {
    if (!s) return;
    setSchoolName(s.name || "");
    setContactEmail(s.contactEmail || "");
    setContactPhone(s.contactPhone || "");
    setAddress(s.address || "");
    setDefaultLocale(normalizeLocale(s.defaultLocale) || DEFAULT_LOCALE);
    setGuideRequired(Boolean(s.guideRequired));
    const c = resolveCountryName(s.country || DEFAULT_COUNTRY);
    setCountry(c);
    setTimezone(resolveTimezoneForCountry(c, s.timezone || "UTC"));
    setLogoPreview(s.logoUrl || null);
    setGradeSheetTemplate(resolveGradeSheetTemplateKey(s.gradeSheetTemplate || "TEMPLATE_1"));
    const lpTpl = String(s.lessonPlanTemplate || "GNET_DEFAULT").toUpperCase();
    setLessonPlanTemplate(lpTpl === "STANDARD_5E" || lpTpl === "WEEKLY_GRID" ? lpTpl : "GNET_DEFAULT");
    setGradeSheetPeriodSettings(parseGradeSheetPeriodSettings(s.gradeSheetPeriodSettings));
    setPeriodSettingsAuto(!s.gradeSheetPeriodSettings);
    setPeriodSettingsDirty(false);
    setTemplateCustomizations(parseTemplateCustomizations(s.templateCustomizations));
    setReportCardTemplate(s.reportCardTemplate || "TEMPLATE_1");
    setTranscriptTemplate(resolveSelectableTranscriptTemplateKey(s.transcriptTemplate));
    setCertificateTemplate(
      resolveCertificateTemplateKey(s.certificateTemplate || "CERT_CLASSIC_BROWN")
    );
    setReceiptTemplates(parseReceiptTemplatesFromSchool(s, user?.role));
    setCertificateDefaults(parseCertificateDefaults(s.certificateDefaults));
    setDocumentSignatories(parseDocumentSignatories(s.documentSignatories));
    setBrandColor(s.brandColor || DEFAULT_BRAND);
    setStreamEnforcement(Boolean(s.streamEnforcement));
    setSavedStreamEnforcement(Boolean(s.streamEnforcement));
    const gradebookDoc = parseGradebookDocument(s.gradebookConfig);
    if (gradebookDoc.default.length || Object.keys(gradebookDoc.tracks).length) {
      setGradebookDocument(gradebookDoc);
    }

    const r = s.payrollAttendanceRules;
    if (r && typeof r === "object") {
      setAttendanceRules({
        enabled: Boolean(r.enabled),
        graceMinutes: Number(r.graceMinutes) || 0,
        deductionPerMissingDay: Number(r.deductionPerMissingDay) || 0,
        deductionPerLate: Number(r.deductionPerLate) || 0,
        blockNonInstructionalRollCall:
          r.blockNonInstructionalRollCall !== undefined
            ? Boolean(r.blockNonInstructionalRollCall)
            : true,
        publishRollCallToCalendar:
          r.publishRollCallToCalendar !== undefined
            ? Boolean(r.publishRollCallToCalendar)
            : true,
      });
    }

    const sp = s.securityPolicy;
    if (sp && typeof sp === "object") {
      setSecurityPolicy({
        passwordMinLength: Math.min(32, Math.max(6, Number(sp.passwordMinLength) || 10)),
        requireStrongPassword: Boolean(sp.requireStrongPassword),
        sessionIdleMinutes: Math.max(0, Number(sp.sessionIdleMinutes) || 0),
        forcePasswordChangeDays: Math.max(0, Number(sp.forcePasswordChangeDays) || 0),
        mfaMode: sp.mfaMode === "OPTIONAL" || sp.mfaMode === "REQUIRED" ? sp.mfaMode : "OFF",
        mfaRequiredRoles: Array.isArray(sp.mfaRequiredRoles) ? sp.mfaRequiredRoles.map(String) : [],
        allowSmsMfa: Boolean(sp.allowSmsMfa),
        requireSecondGradeConfirm: sp.requireSecondGradeConfirm !== false,
      });
    } else {
      setSecurityPolicy(DEFAULT_SECURITY);
    }

    setIdentityRules(parseIdentityNumberRules(s.identityNumberGeneration));
  }, [user?.role]);

  // Consolidated syncFromSchool - runs when either schoolData or school changes
  React.useEffect(() => {
    const source = schoolData || school;
    if (source) syncFromSchool(source);
  }, [schoolData, school, syncFromSchool]);

  const loadStreamSummary = React.useCallback(async () => {
    if (!school?.id || !canManageFullSettings) return;
    setStreamSummaryLoading(true);
    try {
      setStreamSummary(await settingsApi.fetchStreamSummary(school.id));
    } catch {
      setStreamSummary(null);
    } finally {
      setStreamSummaryLoading(false);
    }
  }, [school?.id, canManageFullSettings]);

  React.useEffect(() => {
    if (activeTab === "GRADING" && gradingSubTab === "STRUCTURE") {
      void loadStreamSummary();
    }
  }, [activeTab, gradingSubTab, loadStreamSummary]);

  const loadIdentityStatus = React.useCallback(async () => {
    if (!school?.id) return;
    setIdentityStatusLoading(true);
    try {
      const next = await settingsApi.fetchIdentityNumberRules(school.id);
      if (!next || !next.rules) {
        throw new Error(t("pages:settings.toast.identityNumbersLoadFailed"));
      }
      setIdentityStatus(next);
      setIdentityRules(parseIdentityNumberRules(next.rules));
    } catch (err: any) {
      setIdentityStatus(null);
      showToast(
        err?.message || t("pages:settings.toast.identityNumbersLoadFailed"),
        "error"
      );
    } finally {
      setIdentityStatusLoading(false);
    }
  }, [school?.id, showToast, t]);

  React.useEffect(() => {
    if (activeTab !== "IDENTITY_NUMBERS" || !canManageFullSettings) return;
    void loadIdentityStatus();
  }, [activeTab, canManageFullSettings, loadIdentityStatus]);

  React.useEffect(() => {
    if (!school?.id) return;
    void settingsApi
      .fetchNotificationPrefs(school.id)
      .then((rows) => {
        if (!Array.isArray(rows)) return;
        setNotificationPrefs(mergeNotificationPrefsFromApi(rows));
        setPendingNotificationRemovals([]);
      })
      .catch((err) => {
        console.error("Failed to fetch notification prefs:", err);
        showToast(
          t("pages:settings.toast.notificationPrefsLoadFailed", {
            defaultValue: "Could not load notification preferences",
          }),
          "error"
        );
      });
  }, [school?.id, showToast]);

  React.useEffect(() => {
    if (!school?.id || !canManageLeavePolicies) return;
    void staffService
      .getLeavePolicies(school.id)
      .then((rows) => {
        if (!Array.isArray(rows)) return;
        setLeavePolicies(
          rows.map((r: any) => ({
            id: r.id,
            type: r.type,
            annualDays: Number(r.annualDays) || 0,
            isActive: r.isActive !== false,
          }))
        );
      })
      .catch(() => undefined);
  }, [school?.id, canManageLeavePolicies]);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!school?.id || !accessToken) {
        setStaffForSignatures([]);
        return;
      }
      try {
        const res = await fetch(`/api/schools/${school.id}/staff`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled) setStaffForSignatures(Array.isArray(data) ? data : []);
      } catch {
        if (!cancelled) setStaffForSignatures([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [school?.id, accessToken]);

  // Same roles the identity API lets update another user's record.
  const canEditStaffSignatures = [
    "SCHOOL_ADMIN",
    "IT_ADMIN",
    "REGISTRAR",
    "PRINCIPAL",
  ].includes(user?.role || "");

  const handleSaveStaffSignature = React.useCallback(
    async (staffId: string, signatureUrl: string | null) => {
      const updated = await api.patch(`/api/users/${staffId}`, { signatureUrl });
      const next = updated?.signatureUrl ?? signatureUrl;
      setStaffForSignatures((prev) =>
        prev.map((member) =>
          member.id === staffId ? { ...member, signatureUrl: next } : member
        )
      );
      if (user?.id === staffId) updateUser({ signatureUrl: next });
    },
    [updateUser, user?.id]
  );

  // Live-preview brand while editing Appearance (restore saved brand when leaving tab).
  React.useEffect(() => {
    if (activeTab !== "APPEARANCE") return;
    applySchoolBrandToDocument(brandColor);
    return () => applySchoolBrandToDocument(school?.brandColor || null);
  }, [activeTab, brandColor, school?.brandColor]);

  const loadSubscription = React.useCallback(async () => {
    if (!school?.id) return;
    setSubscriptionLoading(true);
    setSubscriptionError("");
    try {
      const data = (await settingsApi.fetchSubscription(school.id)) as SchoolSubscription;
      setSubscription(data);
    } catch (err) {
      setSubscription(null);
      setSubscriptionError(
        err instanceof Error ? err.message : "Could not load subscription details"
      );
    } finally {
      setSubscriptionLoading(false);
    }
  }, [school?.id]);

  React.useEffect(() => {
    if (activeTab !== "PLAN" || !school?.id) return;
    void loadSubscription();
  }, [activeTab, school?.id, loadSubscription]);

  const handleRefresh = async () => {
    setRefreshing(true);
    const result = await refetchAll();
    const fresh = result.data?.schoolData || schoolData;
    if (fresh) syncFromSchool(fresh);
    if (school?.id) {
      try {
        const rows = await settingsApi.fetchNotificationPrefs(school.id);
        if (Array.isArray(rows)) {
          setNotificationPrefs(mergeNotificationPrefsFromApi(rows));
          setPendingNotificationRemovals([]);
        }
      } catch {
        /* ignore */
      }
      if (activeTab === "PLAN") {
        await loadSubscription();
      }
    }
    setRefreshing(false);
  };

  const legends: GradeLegend[] = React.useMemo(
    () => (Array.isArray(gradeLegends) ? gradeLegends : []),
    [gradeLegends]
  );

  const canManageApiKeys = ["SCHOOL_ADMIN", "IT_ADMIN"].includes(user?.role || "");
  const apiAccessEnabled = hasEntitlement(entitlements, "api_access");
  const isItAdmin = user?.role === "IT_ADMIN";

  const allTabs = [
    { id: "GENERAL", label: t("settings.tabs.general"), icon: SchoolIcon },
    { id: "APPEARANCE", label: t("settings.tabs.appearance"), icon: Palette },
    { id: "CERTIFICATES", label: t("pages:settings.certificateSettingsTab"), icon: ScrollText },
    { id: "GRADING", label: t("settings.tabs.grading"), icon: Award },
    { id: "SCHOOL_YEAR", label: "School Year", icon: CalendarDays },
    { id: "SECURITY", label: t("settings.tabs.security"), icon: Shield },
    { id: "API_KEYS", label: t("settings.tabs.apiKeys"), icon: Key },
    { id: "IDENTITY_NUMBERS", label: t("settings.tabs.identityNumbers"), icon: Hash },
    { id: "NOTIFICATIONS", label: t("settings.tabs.notifications"), icon: Bell },
    { id: "PLAN", label: t("settings.tabs.plan"), icon: CreditCard },
  ] as const;

  const tabs = isItAdmin
    ? allTabs.filter((tab) => ["SECURITY", "API_KEYS", "IDENTITY_NUMBERS"].includes(tab.id))
    : certificateOnly
      ? allTabs.filter((tab) => tab.id === "CERTIFICATES")
      : receiptTemplateOnly
        ? allTabs.filter((tab) =>
            canManageCertificates
              ? ["APPEARANCE", "CERTIFICATES"].includes(tab.id)
              : tab.id === "APPEARANCE"
          )
        : canManageCertificates
          ? allTabs.filter(
              (tab) =>
                (canManageFullSettings || tab.id !== "IDENTITY_NUMBERS") &&
                (tab.id !== "SCHOOL_YEAR" || canManageSchoolYear)
            )
          : allTabs.filter(
              (tab) =>
                tab.id !== "CERTIFICATES" && tab.id !== "IDENTITY_NUMBERS" && tab.id !== "SCHOOL_YEAR"
            );

  React.useEffect(() => {
    if ((receiptTemplateOnly || certificateOnly) && !tabs.some((tab) => tab.id === activeTab)) {
      setActiveTab(tabs[0]?.id || "GENERAL");
    }
  }, [receiptTemplateOnly, certificateOnly, tabs, activeTab]);

  React.useEffect(() => {
    if (!isItAdmin) return;
    if (!["SECURITY", "API_KEYS", "IDENTITY_NUMBERS"].includes(activeTab)) {
      setActiveTab("SECURITY");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isItAdmin, activeTab]);

  React.useEffect(() => {
    if (activeTab === "IDENTITY_NUMBERS" && !canManageFullSettings) {
      setActiveTab(tabs[0]?.id || "GENERAL");
    }
  }, [activeTab, canManageFullSettings, tabs, setActiveTab]);

  React.useEffect(() => {
    if (activeTab === "SCHOOL_YEAR" && !canManageSchoolYear) {
      setActiveTab(tabs[0]?.id || "GENERAL");
    }
  }, [activeTab, canManageSchoolYear, tabs, setActiveTab]);

  // On the horizontal rail (mobile/tablet) the active tab can sit off-screen to
  // the right. Bring it into view instead of leaving the label clipped.
  React.useEffect(() => {
    const nav = tabsNavRef.current;
    const active = activeTabButtonRef.current;
    if (!nav || !active) return;
    if (nav.scrollWidth <= nav.clientWidth + 1) return;
    const navRect = nav.getBoundingClientRect();
    const tabRect = active.getBoundingClientRect();
    if (tabRect.left < navRect.left || tabRect.right > navRect.right) {
      active.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    // `loading`/`receiptTemplateOnly` change when the rail first mounts, so the
    // effect runs again once the nav refs exist.
  }, [activeTab, tabs.length, loading, receiptTemplateOnly]);

  const handleAddScale = () => {
    setNewScales([
      ...newScales,
      { minScore: 0, maxScore: 0, gradeLetter: "", gpaPoints: 0, remark: "" },
    ]);
  };

  const handleRemoveScale = (index: number) => {
    setNewScales(newScales.filter((_, i) => i !== index));
  };

  const handleScaleChange = (index: number, field: keyof GradeScale, value: any) => {
    const updated = [...newScales];
    updated[index] = { ...updated[index], [field]: value };
    setNewScales(updated);
  };

  const handleSaveLegend = async () => {
    if (!school?.id || !newLegendName) return;
    setSaving(true);
    try {
      if (editingLegend) {
        await settingsApi.updateGradeLegend(school.id, editingLegend.id, {
          name: newLegendName,
          category: newLegendCategory,
          scales: newScales,
          passColor: normalizeGradeColor(newPassColor, DEFAULT_GRADE_COLORS.pass),
          failColor: normalizeGradeColor(newFailColor, DEFAULT_GRADE_COLORS.fail),
        });
      } else {
        await settingsApi.createGradeLegend(school.id, {
          name: newLegendName,
          category: newLegendCategory,
          scales: newScales,
          passColor: normalizeGradeColor(newPassColor, DEFAULT_GRADE_COLORS.pass),
          failColor: normalizeGradeColor(newFailColor, DEFAULT_GRADE_COLORS.fail),
        });
      }
      setIsLegendModalOpen(false);
      setEditingLegend(null);
      setNewLegendName("");
      setNewLegendCategory("CLASS");
      setNewScales(DEFAULT_SCALES);
      setNewPassColor(DEFAULT_GRADE_COLORS.pass);
      setNewFailColor(DEFAULT_GRADE_COLORS.fail);
      refetchSettings();
      showToast(t("settings.toast.legendSaved"));
    } catch (err: any) {
      showToast(err.message || t("settings.toast.legendSaveFailed"), "error");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteLegend = async (id: string) => {
    if (!school?.id) return;
    const ok = await confirmAction({
      title: t("settings.confirm.deleteLegendTitle"),
      text: t("settings.confirm.deleteLegendText"),
      confirmText: t("common:delete"),
      danger: true,
    });
    if (!ok) return;
    try {
      await settingsApi.deleteGradeLegend(school.id, id);
      refetchSettings();
      showToast(t("settings.toast.legendDeleted"));
    } catch (err: any) {
      showToast(err.message || t("settings.toast.legendDeleteFailed"), "error");
    }
  };

  const openEditModal = (legend: GradeLegend) => {
    setEditingLegend(legend);
    setNewLegendName(legend.name);
    setNewLegendCategory(legend.category || "CLASS");
    setNewScales(legend.scales);
    setNewPassColor(legend.passColor || DEFAULT_GRADE_COLORS.pass);
    setNewFailColor(legend.failColor || DEFAULT_GRADE_COLORS.fail);
    setIsLegendModalOpen(true);
  };

  const handleLogoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      showToast(t("settings.toast.logoTooLarge"), "error");
      return;
    }
    const reader = new FileReader();
    reader.onloadend = () => setLogoPreview(reader.result as string);
    reader.readAsDataURL(file);
  };

  const handleSave = async () => {
    if (!school?.id) return;
    if (receiptTemplateOnly) {
      setSaving(true);
      try {
        const updatedSchool = await settingsApi.updateReceiptTemplate(school.id, {
          receiptTemplates: receiptTemplatesPatchForRole(user?.role, receiptTemplates),
        });
        setSchool(updatedSchool);
        syncFromSchool(updatedSchool);
        refetchSettings();
        showToast(t("common:successSaved"));
      } catch (err: any) {
        showToast(err.message || t("settings.toast.saveFailed"), "error");
      } finally {
        setSaving(false);
      }
      return;
    }
    if (!schoolName.trim() || !contactEmail.trim()) {
      showToast(t("settings.toast.nameEmailRequired"), "error");
      return;
    }
    setSaving(true);
    try {
      const updatedSchool = await settingsApi.updateSchool(school.id, {
        name: schoolName.trim(),
        contactEmail: contactEmail.trim(),
        contactPhone: contactPhone.trim() || null,
        address: address.trim() || null,
        country,
        timezone,
        defaultLocale,
        guideRequired,
        logoUrl: logoPreview,
        gradeSheetTemplate,
        lessonPlanTemplate,
        templateCustomizations: serializeTemplateCustomizations(templateCustomizations),
        // Leave the stored choice untouched unless the user edited it; "auto"
        // saves as null so future calendar changes keep flowing through.
        ...(periodSettingsDirty
          ? {
              gradeSheetPeriodSettings: periodSettingsAuto
                ? null
                : serializeGradeSheetPeriodSettings(gradeSheetPeriodSettings),
            }
          : {}),
        reportCardTemplate,
        transcriptTemplate,
        certificateTemplate,
        certificateDefaults,
        documentSignatories,
        brandColor,
        payrollAttendanceRules: attendanceRules,
      });
      // The school settings are saved at this point. A receipt-template
      // failure must not be reported as "nothing was saved".
      let latestSchool = updatedSchool;
      let receiptError: any = null;
      if (canManageReceiptTemplate) {
        try {
          latestSchool = await settingsApi.updateReceiptTemplate(school.id, {
            receiptTemplates: receiptTemplatesPatchForRole(user?.role, receiptTemplates),
          });
        } catch (err: any) {
          receiptError = err;
        }
      }
      setSchool({
        ...latestSchool,
        defaultLocale: latestSchool.defaultLocale ?? defaultLocale,
        guideRequired: latestSchool.guideRequired ?? guideRequired,
      });
      syncFromSchool(latestSchool);
      refetchSettings();
      if (receiptError) {
        showToast(
          t("settings.toast.receiptTemplateSaveFailed", {
            defaultValue:
              "Settings saved, but the receipt template could not be updated: {{error}}",
            error: receiptError?.message || "",
          }),
          "error"
        );
      } else {
        showToast(t("common:successSaved"));
      }
    } catch (err: any) {
      showToast(err.message || t("settings.toast.saveFailed"), "error");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveCertificates = async () => {
    if (!school?.id) return;
    setSaving(true);
    try {
      const updatedSchool = await settingsApi.updateCertificateSettings(school.id, {
        certificateTemplate,
        certificateDefaults,
      });
      setSchool(updatedSchool);
      syncFromSchool(updatedSchool);
      refetchSettings();
      showToast(t("common:successSaved"));
    } catch (err: any) {
      showToast(err.message || t("settings.toast.saveFailed"), "error");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAttendanceOnly = async () => {
    if (!school?.id) return;
    setSaving(true);
    try {
      const updatedSchool = await settingsApi.updateSchool(school.id, {
        payrollAttendanceRules: attendanceRules,
      });
      setSchool(updatedSchool);
      syncFromSchool(updatedSchool);
      refetchSettings();
      showToast(t("settings.toast.attendanceSaved"));
    } catch (err: any) {
      showToast(err.message || t("settings.toast.attendanceSaveFailed"), "error");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveLeavePolicies = async () => {
    if (!school?.id) return;
    setSaving(true);
    try {
      const updated = await staffService.updateLeavePolicies(
        school.id,
        leavePolicies.map((p) => ({
          type: p.type,
          annualDays: p.annualDays,
          isActive: p.isActive,
        }))
      );
      setLeavePolicies(
        (Array.isArray(updated) ? updated : []).map((r: any) => ({
          id: r.id,
          type: r.type,
          annualDays: Number(r.annualDays) || 0,
          isActive: r.isActive !== false,
        }))
      );
      showToast(t("settings.leavePolicies.saved"));
    } catch (err: any) {
      showToast(err.message || t("settings.leavePolicies.saveFailed"), "error");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSecurity = async () => {
    if (!school?.id) return;
    setSaving(true);
    try {
      if (canManageFullSettings) {
        const updatedSchool = await settingsApi.updateSchool(school.id, {
          securityPolicy,
        });
        setSchool(updatedSchool);
        syncFromSchool(updatedSchool);
      } else if (canManageGradePolicy) {
        // Custom role with only the grade policy capability: one field, one
        // dedicated endpoint - never the whole school record.
        await settingsApi.updateGradeApprovalPolicy(
          school.id,
          securityPolicy.requireSecondGradeConfirm
        );
      } else {
        throw new Error(t("settings.toast.securitySaveFailed"));
      }
      refetchSettings();
      showToast(t("settings.toast.securitySaved"));
    } catch (err: any) {
      showToast(err.message || t("settings.toast.securitySaveFailed"), "error");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveIdentityNumbers = async () => {
    if (!school?.id || !canManageFullSettings) return;
    setSaving(true);
    try {
      const updatedSchool = await settingsApi.updateSchool(school.id, {
        identityNumberGeneration: identityRules,
      });
      setSchool(updatedSchool);
      syncFromSchool(updatedSchool);
      await loadIdentityStatus();
      refetchSettings();
      showToast(t("settings.identityNumberTab.saved"));
    } catch (err: any) {
      showToast(err.message || t("settings.identityNumberTab.saveFailed"), "error");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveNotifications = async () => {
    if (!school?.id) return;
    setSaving(true);
    try {
      const rows = await settingsApi.updateNotificationPrefs(school.id, notificationPrefs, pendingNotificationRemovals);
      if (Array.isArray(rows)) {
        setNotificationPrefs(mergeNotificationPrefsFromApi(rows));
        setPendingNotificationRemovals([]);
      }
      showToast(t("settings.toast.notificationsSaved"));
    } catch (err: any) {
      showToast(err.message || t("settings.toast.notificationsSaveFailed"), "error");
    } finally {
      setSaving(false);
    }
  };

  const displaySchool = schoolData || school;
  const showSave =
    activeTab === "GENERAL" || activeTab === "APPEARANCE";

  if (loading && !schoolData && !school) {
    return (
      <div className="max-w-6xl mx-auto space-y-8 w-full min-w-0 pb-16">
        <div className={`${cardShell} h-36 animate-pulse bg-slate-50`} />
        <div className="flex flex-col lg:flex-row gap-8">
          <div className="lg:w-56 h-64 rounded-2xl bg-slate-100 animate-pulse" />
          <div className={`${cardShell} flex-1 h-80 animate-pulse bg-slate-50`} />
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-8 w-full min-w-0 pb-16">
      <PageToast toast={toast} />

      <SettingsChrome
        title={receiptTemplateOnly ? t("settings.receiptTemplate") : undefined}
        subtitle={receiptTemplateOnly ? t("settings.receiptTemplateHint") : undefined}
        showSave={showSave}
        saving={saving}
        refreshing={refreshing}
        onSave={handleSave}
        onRefresh={handleRefresh}
      />

      <div className={receiptTemplateOnly ? "w-full" : "flex flex-col gap-4 lg:flex-row lg:gap-8"}>
        {!receiptTemplateOnly && (
          <nav
            ref={tabsNavRef}
            aria-label={t("settings.chromeTitle")}
            className={`sticky top-0 z-20 flex shrink-0 gap-1.5 overflow-x-auto p-3 lg:w-56 lg:flex-col lg:gap-1 lg:overflow-x-hidden lg:overflow-y-auto lg:top-6 lg:self-start lg:max-h-[calc(100vh-11rem)] ${cardShell}`}
          >
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={active ? activeTabButtonRef : undefined}
                  type="button"
                  onClick={() => setActiveTab(tab.id as TabId)}
                  aria-current={active ? "page" : undefined}
                  className={`flex shrink-0 items-center justify-start gap-2 whitespace-nowrap rounded-xl px-3.5 py-2.5 text-start text-sm font-bold transition-colors lg:w-full lg:gap-3 lg:whitespace-normal lg:px-4 lg:py-3 ${
                    active
                      ? "bg-indigo-600 text-white"
                      : "text-slate-500 hover:bg-slate-50 hover:text-slate-900"
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0 lg:w-5 lg:h-5" />
                  <span className="min-w-0">{tab.label}</span>
                </button>
              );
            })}
          </nav>
        )}

        <div className={`${receiptTemplateOnly ? "w-full" : "flex-1"} ${cardShell} p-5 sm:p-8 space-y-8 min-w-0`}>
          {activeTab === "GENERAL" && (
            <>
              <AttendancePayrollSettingsCard
                rules={attendanceRules}
                setRules={setAttendanceRules}
                saving={saving}
                onSave={() => void handleSaveAttendanceOnly()}
              />
              {canManageLeavePolicies && (
                <LeavePoliciesSettingsCard
                  policies={leavePolicies}
                  setPolicies={setLeavePolicies}
                  saving={saving}
                  onSave={() => void handleSaveLeavePolicies()}
                />
              )}
            </>
          )}
          {activeTab === "GENERAL" && (
            <motion.div
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2 }}
              className="space-y-8"
            >
              <div>
                <h2 className="text-lg font-extrabold tracking-tight text-slate-900">
                  School profile
                </h2>
                <p className="text-sm text-slate-500 mt-1">
                  Contact details and regional defaults used across the portal.
                </p>
              </div>

              {(displaySchool?.slug ||
                displaySchool?.schoolCode ||
                displaySchool?.status) && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="rounded-2xl border border-slate-100 bg-slate-50 px-4 py-3">
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      Slug
                    </p>
                    <p className="text-sm font-mono font-bold text-slate-800 mt-1">
                      /{displaySchool.slug}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-slate-100 bg-slate-50 px-4 py-3">
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                      <Hash className="w-3 h-3" /> School code
                    </p>
                    <p className="text-sm font-mono font-bold text-slate-800 mt-1">
                      {displaySchool.schoolCode || "—"}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-slate-100 bg-slate-50 px-4 py-3">
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      Status
                    </p>
                    <p className="text-sm font-bold text-slate-800 mt-1 uppercase tracking-wide">
                      {displaySchool.status || "—"}
                    </p>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div>
                  <label className={fieldLabel} htmlFor="school-name">
                    School name
                  </label>
                  <input
                    id="school-name"
                    type="text"
                    value={schoolName}
                    onChange={(e) => setSchoolName(e.target.value)}
                    className={fieldInput}
                    required
                  />
                </div>
                <div>
                  <label className={fieldLabel} htmlFor="school-email">
                    Contact email
                  </label>
                  <div className="relative">
                    <Mail className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                    <input
                      id="school-email"
                      type="email"
                      value={contactEmail}
                      onChange={(e) => setContactEmail(e.target.value)}
                      className={`${fieldInput} pl-11`}
                      required
                    />
                  </div>
                </div>
                <div>
                  <label className={fieldLabel} htmlFor="school-phone">
                    Contact phone
                  </label>
                  <div className="relative">
                    <Phone className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                    <input
                      id="school-phone"
                      type="text"
                      value={contactPhone}
                      onChange={(e) => setContactPhone(e.target.value)}
                      className={`${fieldInput} pl-11`}
                    />
                  </div>
                </div>
                <div>
                  <label className={fieldLabel} htmlFor="school-address">
                    Address
                  </label>
                  <div className="relative">
                    <MapPin className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                    <input
                      id="school-address"
                      type="text"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      className={`${fieldInput} pl-11`}
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-4 pt-2 border-t border-slate-100">
                <h3 className="text-sm font-extrabold tracking-tight text-slate-900 flex items-center gap-2">
                  <Globe className="w-4 h-4 text-indigo-600" />
                  Regional settings
                </h3>
                <CountryTimezoneFields
                  country={country}
                  timezone={timezone}
                  onCountryChange={setCountry}
                  onTimezoneChange={setTimezone}
                />
                <LanguageSelect
                  id="school-default-locale"
                  value={defaultLocale}
                  label={t("common:schoolDefaultLanguage")}
                  hint={t("common:schoolDefaultLanguageHint")}
                  applyImmediately={false}
                  onChange={setDefaultLocale}
                />
                <label className="mt-6 flex cursor-pointer items-start gap-3 rounded-2xl border border-slate-100 bg-slate-50/80 p-4">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    checked={guideRequired}
                    onChange={(e) => setGuideRequired(e.target.checked)}
                  />
                  <span>
                    <span className="block text-sm font-semibold text-slate-900">
                      {t("guide.guideRequiredLabel", { ns: "pages" })}
                    </span>
                    <span className="mt-1 block text-sm text-slate-500">
                      {t("guide.guideRequiredHint", { ns: "pages" })}
                    </span>
                  </span>
                </label>
              </div>
            </motion.div>
          )}

          {activeTab === "APPEARANCE" && (
            <AppearanceSettingsTab
              logoPreview={logoPreview}
              brandColor={brandColor}
              gradeSheetTemplate={gradeSheetTemplate}
              lessonPlanTemplate={lessonPlanTemplate}
              gradeSheetPeriodSettings={gradeSheetPeriodSettings}
              derivedGradeSheetPeriodSettings={derivedGradeSheetPeriodSettings}
              academicCalendarHref={`/${slug}/settings/academic-calendar`}
              calendar={calendar}
              reportCardTemplate={reportCardTemplate}
              transcriptTemplate={transcriptTemplate}
              certificateTemplate={certificateTemplate}
              certificateDefaults={certificateDefaults}
              documentSignatories={documentSignatories}
              staff={staffForSignatures}
              handleLogoChange={handleLogoChange}
              onRemoveLogo={() => setLogoPreview(null)}
              setBrandColor={setBrandColor}
              setGradeSheetTemplate={setGradeSheetTemplate}
              setLessonPlanTemplate={setLessonPlanTemplate}
              setGradeSheetPeriodSettings={(next) => {
                setGradeSheetPeriodSettings(next);
                setPeriodSettingsDirty(true);
              }}
              periodSettingsAuto={periodSettingsAuto}
              setPeriodSettingsAuto={(next) => {
                setPeriodSettingsAuto(next);
                setPeriodSettingsDirty(true);
              }}
              setReportCardTemplate={setReportCardTemplate}
              setTranscriptTemplate={setTranscriptTemplate}
              setCertificateTemplate={setCertificateTemplate}
              setCertificateDefaults={setCertificateDefaults}
              setDocumentSignatories={setDocumentSignatories}
              canEditStaffSignatures={canEditStaffSignatures}
              onSaveStaffSignature={handleSaveStaffSignature}
              setPreviewType={setPreviewType}
              setPreviewTemplate={setPreviewTemplate}
              setPreviewReceiptType={setPreviewReceiptType}
              receiptTemplates={receiptTemplates}
              receiptTypeKeys={receiptTypeKeys}
              setReceiptTemplateForType={(type, id) =>
                setReceiptTemplates((prev) => ({ ...prev, [type]: id }))
              }
              schoolId={school?.id}
              schoolName={schoolName}
              address={address}
              receiptTemplateOnly={receiptTemplateOnly}
            />
          )}

          {activeTab === "CERTIFICATES" && canManageCertificates && (
            <CertificateSettingsTab
              schoolId={school?.id}
              accessToken={accessToken}
              certificateTemplate={certificateTemplate}
              certificateDefaults={certificateDefaults}
              staff={staffForSignatures}
              saving={saving}
              setCertificateTemplate={setCertificateTemplate}
              setCertificateDefaults={setCertificateDefaults}
              onSave={() => void handleSaveCertificates()}
            />
          )}

          {activeTab === "GRADING" && (
            <GradingSettingsTab
              gradingSubTab={gradingSubTab}
              setGradingSubTab={setGradingSubTab}
              legends={legends}
              setEditingLegend={setEditingLegend}
              setNewLegendName={setNewLegendName}
              setNewLegendCategory={setNewLegendCategory}
              setNewScales={setNewScales}
              newPassColor={newPassColor}
              newFailColor={newFailColor}
              setNewPassColor={setNewPassColor}
              setNewFailColor={setNewFailColor}
              setIsLegendModalOpen={setIsLegendModalOpen}
              openEditModal={openEditModal}
              handleDeleteLegend={handleDeleteLegend}
              gradebookDocument={gradebookDocument}
              setGradebookDocument={setGradebookDocument}
              streamEnforcement={streamEnforcement}
              setStreamEnforcement={setStreamEnforcement}
              savedStreamEnforcement={savedStreamEnforcement}
              streamSummary={streamSummary}
              streamSummaryLoading={streamSummaryLoading}
              calendar={calendar}
              onAssignMissing={() => navigate(`/${slug}/students?stream=UNASSIGNED`)}
              onRefresh={refetchSettings}
              schoolId={school?.id}
              setSchool={setSchool}
              saving={saving}
              setSaving={setSaving}
              showToast={showToast}
            />
          )}

          {activeTab === "SCHOOL_YEAR" && canManageSchoolYear && (
            <SchoolYearSettingsTab
              schoolId={school?.id}
              slug={slug}
              canManage={canManageSchoolYear}
              showToast={showToast}
            />
          )}

          {activeTab === "SECURITY" && (
            <>
              <SecuritySettingsTab
                policy={securityPolicy}
                setPolicy={setSecurityPolicy}
                saving={saving}
                onSave={() => void handleSaveSecurity()}
                canManageGradePolicy={canManageGradePolicy}
                gradePolicyOnly={!canManageFullSettings && canManageGradePolicy}
                extraRoles={activeCustomRoles.map((role) => ({
                  value: `${CUSTOM_ROLE_VALUE_PREFIX}${role.id}`,
                  label: role.name,
                }))}
              />
            </>
          )}

          {activeTab === "IDENTITY_NUMBERS" && canManageFullSettings && (
            <IdentityNumberGenerationTab
              rules={identityRules}
              setRules={setIdentityRules}
              status={identityStatus}
              statusLoading={identityStatusLoading}
              saving={saving}
              onSave={() => void handleSaveIdentityNumbers()}
              onRefreshStatus={() => void loadIdentityStatus()}
            />
          )}

          {activeTab === "API_KEYS" && canManageApiKeys && school?.id && (
            <ApiKeysSettingsCard
              schoolId={school.id}
              enabled={apiAccessEnabled}
              showToast={showToast}
            />
          )}

          {activeTab === "NOTIFICATIONS" && (
            <NotificationsSettingsTab
              prefs={notificationPrefs}
              setPrefs={setNotificationPrefs}
              saving={saving}
              onSave={() => void handleSaveNotifications()}
              pendingRemovals={pendingNotificationRemovals}
              setPendingRemovals={setPendingNotificationRemovals}
            />
          )}

          {activeTab === "PLAN" && (
            <SubscriptionSettingsTab
              subscription={subscription}
              loading={subscriptionLoading || refreshing}
              error={subscriptionError}
              onRefresh={() => void loadSubscription()}
            />
          )}
        </div>
      </div>

      <AnimatePresence>
        {isLegendModalOpen && (
          <GradeLegendModal
            editingLegend={editingLegend}
            handleAddScale={handleAddScale}
            handleRemoveScale={handleRemoveScale}
            handleSaveLegend={handleSaveLegend}
            handleScaleChange={handleScaleChange}
            newLegendCategory={newLegendCategory}
            newLegendName={newLegendName}
            newScales={newScales}
            newPassColor={newPassColor}
            newFailColor={newFailColor}
            setNewPassColor={setNewPassColor}
            setNewFailColor={setNewFailColor}
            saving={saving}
            setIsLegendModalOpen={setIsLegendModalOpen}
            setNewLegendCategory={setNewLegendCategory}
            setNewLegendName={setNewLegendName}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {previewTemplate && (
          <TemplatePreviewModal
            previewTemplate={previewTemplate}
            previewType={previewType}
            schoolId={school?.id}
            schoolName={schoolName}
            address={address}
            logoUrl={logoPreview}
            brandColor={brandColor}
            previewOptions={{
              school: {
                ...(displaySchool || {}),
                name: schoolName,
                address,
                country,
                contactPhone,
                contactEmail,
                logoUrl: logoPreview,
                brandColor,
              },
              calendar,
              documentSignatories,
              staff: staffForSignatures,
              logoUrl: logoPreview,
              brandColor,
              certificateDefaults,
              gradeLegends: legends,
              gradebookConfig: school?.gradebookConfig ?? null,
              periodSettings: periodSettingsAuto ? null : gradeSheetPeriodSettings,
              templateCustomizations:
                serializeTemplateCustomizations(templateCustomizations),
            }}
            watermarkOpacity={
              previewCustomization.watermarkOpacity ?? DEFAULT_WATERMARK_OPACITY_PCT
            }
            watermarkSize={previewCustomization.watermarkSize ?? DEFAULT_WATERMARK_SIZE_PCT}
            onWatermarkOpacityChange={(next) =>
              setPreviewWatermark({ watermarkOpacity: next })
            }
            onWatermarkSizeChange={(next) => setPreviewWatermark({ watermarkSize: next })}
            setGradeSheetTemplate={setGradeSheetTemplate}
            setPreviewTemplate={setPreviewTemplate}
            setReportCardTemplate={setReportCardTemplate}
            setTranscriptTemplate={setTranscriptTemplate}
            setCertificateTemplate={setCertificateTemplate}
            setReceiptTemplateForType={(type, id) =>
              setReceiptTemplates((prev) => ({ ...prev, [type]: id }))
            }
            previewReceiptType={previewReceiptType}
          />
        )}
      </AnimatePresence>
    </div>
  );
};

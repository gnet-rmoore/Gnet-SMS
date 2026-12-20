import React, { useState, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { motion } from "motion/react";
import { PageShell } from "../../components/ui";
import { useListFilters, type FilterFieldDef } from "../list-filters";
import { useAuthStore } from "../../store/authStore";
import { useRegistrarQuery } from "./hooks/useRegistrarQuery";
import { useApplicationsQuery } from "./hooks/useApplicationsQuery";
import { registrarApi } from "./api";
import { EditStudentModal } from "./components/EditStudentModal";
import { ApplicationReviewModal } from "./components/ApplicationReviewModal";
import { EnrollCredentialsModal } from "./components/EnrollCredentialsModal";
import { StudentDossierModal } from "./components/StudentDossierModal";
import { OverviewTab } from "./components/OverviewTab";
import { DirectoryTab } from "./components/DirectoryTab";
import { AdmissionsTab } from "./components/AdmissionsTab";
import { ManualAdmissionTab } from "./components/ManualAdmissionTab";
import { OnlineRegistrationCard } from "./components/OnlineRegistrationCard";
import { EntranceExamSettingsCard } from "./components/EntranceExamSettingsCard";
import { PromotionStatementReport, type ReportPeriod } from "../promotion-statement/components/PromotionStatementReport";
import { academicCalendarApi } from "../academics-shared/calendar/api";
import { periodsOf } from "../academics-shared/calendar/selectors";
import { buildGradeOptions } from "../academics-shared/gradeSubjectLabels";
import type { PlacementLink, TabType } from "./types";
import { RegistrarChrome } from "./components/RegistrarChrome";
import { usePageActions } from "./hooks/usePageActions";
import { ImportRosterModal } from "../bulk-import/ImportRosterModal";
import { bulkImportApi } from "../bulk-import/api";
import { emptyManualAdmissionForm } from "./lib/manualAdmissionForm";
import { useTranslation } from "react-i18next";
import { hasCapabilityOrRole } from "../../lib/capabilities";
import { api } from "../../services/api";

export const Registrar = () => {
  const { t } = useTranslation("pages");
  const [searchParams] = useSearchParams();
  const { school, accessToken, user, capabilities } = useAuthStore();
  const {
    students,
    gradeLevels,
    classrooms,
    loading,
    gradeLevelsLoading,
    gradeLevelsError,
    invalidate: refetchRegistrar,
  } = useRegistrarQuery();

  const [activeTab, setActiveTab] = useState<TabType>(() => {
    const requested = new URLSearchParams(window.location.search).get("tab");
    const valid: TabType[] = [
      "overview",
      "directory",
      "admissions",
      "promotion_statement",
      "new_admission",
    ];
    return valid.includes(requested as TabType) ? (requested as TabType) : "overview";
  });
  const [reportPeriods, setReportPeriods] = useState<ReportPeriod[]>([]);
  const [showImportModal, setShowImportModal] = useState(false);

  React.useEffect(() => {
    if (activeTab !== "promotion_statement" || !school?.id) return;
    let cancelled = false;
    academicCalendarApi
      .fetchCalendar(school.id)
      .then((res) => {
        if (cancelled) return;
        setReportPeriods(
          periodsOf(res)
            .filter((p) => p.id)
            .map((p) => ({
              id: p.id as string,
              label: p.label || p.shortCode || "Period",
              shortCode: p.shortCode || p.label || "P",
            }))
        );
      })
      .catch(() => setReportPeriods([]));
    return () => {
      cancelled = true;
    };
  }, [activeTab, school?.id]);

  // Search & Filters
  const selectedGradeFilterIds = useMemo(() => {
    const value = searchParams.get("gradeLevelId");
    return value ? [value] : [];
  }, [searchParams]);
  const gradeFilterOptions = useMemo(
    () =>
      buildGradeOptions(gradeLevels, selectedGradeFilterIds).map((gl) => ({
        value: gl.id,
        label: gl.label,
      })),
    [gradeLevels, selectedGradeFilterIds]
  );
  const directoryFilterFields: FilterFieldDef[] = useMemo(
    () => [
      {
        key: "gradeLevelId",
        label: `${t("common:all")} ${t("common:gradeLevel")}`,
        type: "enum",
        primary: true,
        allLabel: `${t("common:all")} ${t("common:gradeLevel")}`,
        options: gradeFilterOptions,
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, gradeFilterOptions]
  );
  const directoryFilters = useListFilters({ fields: directoryFilterFields, syncUrl: true });

  const APPLICATION_STATUSES = [
    "PENDING",
    "UNDER_REVIEW",
    "WAITLISTED",
    "FEE_PENDING",
    "DOCS_PENDING",
    "APPROVED",
    "REJECTED",
    "ENROLLED",
    "WITHDRAWN",
  ] as const;
  const admissionsFilterFields: FilterFieldDef[] = useMemo(
    () => [
      {
        key: "status",
        label: t("admissions.admissionsTab.allStatuses"),
        type: "enum",
        primary: true,
        allLabel: t("admissions.admissionsTab.allStatuses"),
        options: APPLICATION_STATUSES.map((status) => ({
          value: status,
          label: t(`admissions.status.${status}`),
        })),
      },
      {
        key: "gradeLevelId",
        label: `${t("common:all")} ${t("common:gradeLevel")}`,
        type: "enum",
        allLabel: `${t("common:all")} ${t("common:gradeLevel")}`,
        options: gradeFilterOptions,
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, gradeFilterOptions]
  );
  const admissionsFilters = useListFilters({ fields: admissionsFilterFields, syncUrl: true });

  const {
    applications,
    total: applicationsTotal,
    page: applicationsPage,
    pageSize: applicationsPageSize,
    loading: applicationsLoading,
    invalidate: invalidateApplications,
  } = useApplicationsQuery({
    q: admissionsFilters.committedQ,
    status: admissionsFilters.values.status,
    gradeLevelId: admissionsFilters.values.gradeLevelId,
    page: admissionsFilters.page,
    pageSize: admissionsFilters.pageSize,
  });

  const funnelQuery = useQuery({
    queryKey: ["admission-funnel", school?.id],
    enabled: Boolean(school?.id),
    queryFn: async () => {
      if (!school?.id) throw new Error("Missing school");
      return registrarApi.fetchFunnel(school.id) as Promise<{
        total: number;
        byStatus: Record<string, number>;
        waitlisted: number;
        stageMetrics?: {
          completed: Record<string, { samples: number; averageMs: number }>;
          current: Record<string, { count: number; averageMs: number; oldestMs: number }>;
        } | null;
      }>;
    },
  });

  const recentAppsQuery = useQuery({
    queryKey: ["admission-recent", school?.id],
    enabled: Boolean(school?.id),
    queryFn: async () => {
      if (!school?.id) throw new Error("Missing school");
      const raw = await registrarApi.fetchApplications(school.id, { page: "1", pageSize: "5" });
      return Array.isArray((raw as any)?.items) ? (raw as any).items : Array.isArray(raw) ? raw : [];
    },
  });

  const refetchAll = () => {
    refetchRegistrar();
    invalidateApplications();
    funnelQuery.refetch();
    recentAppsQuery.refetch();
  };

  // Selection states for Modals / Active Sub-views
  const [selectedStudent, setSelectedStudent] = useState<any | null>(null);
  const [selectedApp, setSelectedApp] = useState<any | null>(null);

  // Form States
  const [showEditStudentModal, setShowEditStudentModal] = useState(false);
  const [showAppReviewModal, setShowAppReviewModal] = useState(false);
  const [studentFormData, setStudentFormData] = useState({
    id: "",
    name: "",
    email: "",
    phone: "",
    photoUrl: null as string | null,
    dob: "",
    gender: "MALE",
    address: "",
    parentName: "",
    parentPhone: "",
    gradeLevelId: "",
    isActive: true
  });

  // Application Review States
  const [docsChecklist, setDocsChecklist] = useState({
    birthCertificate: false,
    transcripts: false,
    idCopy: false,
    medicalRecords: false
  });
  const [evaluationData, setEvaluationData] = useState({
    testScore: "",
    interviewRating: "3",
    comments: "",
    generalNotes: ""
  });

  // Student Dossier Drawer
  const [dossierTab, setDossierTab] = useState<"profile" | "transcript">("profile");
  const [isPrintTranscriptMode, setIsPrintTranscriptMode] = useState(false);
  const [selectedClassroomId, setSelectedClassroomId] = useState("");
  const [waiveFee, setWaiveFee] = useState(false);
  const [waiveDocs, setWaiveDocs] = useState(false);
  const [enrollCredentials, setEnrollCredentials] = useState<any>(null);
  const [entranceFeeAmount, setEntranceFeeAmount] = useState("");

  // Manual Admission Form State
  const [manualAdmissionForm, setManualAdmissionForm] = useState(emptyManualAdmissionForm);

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  const {
    parseAppNotes,
    parseAppDocuments,
    fetchData,
    handleOpenEditStudent,
    handleSaveStudent,
    handleDeleteStudent,
    handleOpenReviewApp,
    handleToggleDoc,
    handleSaveReview,
    handleManualAdmissionSubmit,
    handleUploadAdmissionDoc,
    handleOpenAdmissionDoc,
    handleReviewAdmissionDoc,
    handleCompleteEntrance,
    handleAssignClassroom,
    handleCreateEntranceFee,
    handleRevealTempPassword,
    handleReviewEntrance,
    handleIssueEntrancePaper,
    handleRecordEntranceResult,
    handleDecideEntrance,
    handleVoidEntrancePaper,
  } = usePageActions({
    school,
    accessToken,
    students,
    applications,
    gradeLevels,
    classrooms,
    refetchRegistrar: refetchAll,
    setStudentFormData,
    setShowEditStudentModal,
    setSelectedStudent,
    studentFormData,
    setSubmitting,
    setErrorMessage,
    setSuccessMessage,
    setDocsChecklist,
    setEvaluationData,
    setShowAppReviewModal,
    setSelectedApp,
    docsChecklist,
    evaluationData,
    selectedApp,
    selectedClassroomId,
    setSelectedClassroomId,
    manualAdmissionForm,
    setManualAdmissionForm,
    setActiveTab,
    waiveFee,
    waiveDocs,
    setEnrollCredentials,
  });

  const funnelByStatus = funnelQuery.data?.byStatus ?? {};
  const pendingAppsCount = funnelByStatus.PENDING ?? 0;
  const underReviewAppsCount = funnelByStatus.UNDER_REVIEW ?? 0;
  const approvedAppsCount = funnelByStatus.APPROVED ?? 0;
  const waitlistedCount = funnelQuery.data?.waitlisted ?? funnelByStatus.WAITLISTED ?? 0;
  const totalApplicationsCount = funnelQuery.data?.total ?? applicationsTotal;

  const handleExportCsv = async () => {
    if (!school?.id) return;
    const params: Record<string, string> = {};
    const status = admissionsFilters.values.status;
    const gradeLevelId = admissionsFilters.values.gradeLevelId;
    const q = admissionsFilters.committedQ.trim();
    if (status) params.status = status;
    if (gradeLevelId) params.gradeLevelId = gradeLevelId;
    if (q) params.q = q;
    try {
      // window.open cannot carry the bearer token: fetch through the API client.
      const csv = await api.get(`/api/schools/${school.id}/applications/export.csv`, { params });
      const blob = new Blob(["\uFEFF" + String(csv ?? "")], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `applications-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch {
      setErrorMessage(
        t("admissions.toast.exportFailed", { defaultValue: "Could not export applications." })
      );
    }
  };

  const canImportStudents = hasCapabilityOrRole(
    capabilities,
    "action.bulk_import.roster",
    ["SCHOOL_ADMIN", "REGISTRAR"],
    user?.role
  );
  const placementLink: PlacementLink | null = school?.slug
    ? ["SCHOOL_ADMIN", "REGISTRAR"].includes(String(user?.role || ""))
      ? {
          href: `/${school.slug}/enrollment`,
          label: t("enrollment.title"),
          description: t("enrollment.subtitle"),
        }
      : user?.role === "PRINCIPAL"
        ? {
            href: `/${school.slug}/classrooms`,
            label: t("nav:items.classrooms"),
            description: t("classrooms.subtitle"),
          }
        : null
    : null;
  const totalStudentsCount = students.length;
  const activeStudentsCount = students.filter((s) => s.isActive).length;
  const classroomsCount = classrooms.length;

  const openWaitlist = () => {
    admissionsFilters.clear();
    admissionsFilters.setValue("status", "WAITLISTED");
    setActiveTab("admissions");
  };

  // Filter lists
  const filteredStudents = students.filter((student) => {
    const q = directoryFilters.committedQ.toLowerCase();
    const matchesSearch =
      !q ||
      (student.name || "").toLowerCase().includes(q) ||
      (student.email || "").toLowerCase().includes(q) ||
      (student.phone || "").toLowerCase().includes(q);

    const gradeLevelId = directoryFilters.values.gradeLevelId;
    const matchesGrade = gradeLevelId ? student.gradeLevelId === gradeLevelId : true;
    return matchesSearch && matchesGrade;
  });

  return (
    <PageShell width="wide" className="pb-16">
      <RegistrarChrome
        activeTab={activeTab}
        errorMessage={errorMessage}
        pendingAppsCount={pendingAppsCount}
        placementLink={placementLink}
        school={school}
        setActiveTab={setActiveTab}
        successMessage={successMessage}
        underReviewAppsCount={underReviewAppsCount}
      />
      {loading ? (
        <div className="flex flex-col items-center justify-center py-20 bg-white border border-slate-200 rounded-[32px] shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] space-y-4">
          <div className="w-12 h-12 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin" />
          <p className="text-slate-500 font-medium">{t("admissions.loading")}</p>
        </div>
      ) : (
        <motion.div
          key={activeTab}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
        >
          {activeTab === "overview" && (
            <OverviewTab
              activeStudentsCount={activeStudentsCount}
              approvedAppsCount={approvedAppsCount}
              classroomsCount={classroomsCount}
              funnelByStatus={funnelByStatus}
              stageMetrics={funnelQuery.data?.stageMetrics ?? null}
              gradeLevels={gradeLevels}
              pendingAppsCount={pendingAppsCount}
              recentApplications={recentAppsQuery.data ?? []}
              students={students}
              totalApplicationsCount={totalApplicationsCount}
              totalStudentsCount={totalStudentsCount}
              underReviewAppsCount={underReviewAppsCount}
              onExportCsv={handleExportCsv}
              onOpenWaitlist={openWaitlist}
              placementLink={placementLink}
              onlineRegistrationSlot={
                <div className="space-y-6">
                  <OnlineRegistrationCard
                    onMessage={(msg, kind) => {
                      if (kind === "error") {
                        setErrorMessage(msg);
                        setSuccessMessage("");
                      } else {
                        setSuccessMessage(msg);
                        setErrorMessage("");
                      }
                    }}
                  />
                  <EntranceExamSettingsCard
                    onMessage={(msg, kind) => {
                      if (kind === "error") {
                        setErrorMessage(msg);
                        setSuccessMessage("");
                      } else {
                        setSuccessMessage(msg);
                        setErrorMessage("");
                      }
                    }}
                  />
                </div>
              }
            />
          )}

          {activeTab === "directory" && (
            <DirectoryTab
              filteredStudents={filteredStudents}
              gradeLevels={gradeLevels}
              handleDeleteStudent={handleDeleteStudent}
              handleOpenEditStudent={handleOpenEditStudent}
              setSelectedStudent={setSelectedStudent}
              filterFields={directoryFilterFields}
              filters={directoryFilters}
              savedViewsScope={school?.id ? `${school.id}:registrar-directory` : undefined}
              onImportStudents={canImportStudents ? () => setShowImportModal(true) : undefined}
            />
          )}

          {activeTab === "admissions" && (
            <AdmissionsTab
              filterFields={admissionsFilterFields}
              filters={admissionsFilters}
              savedViewsScope={school?.id ? `${school.id}:registrar-admissions` : undefined}
              approvedAppsCount={approvedAppsCount}
              applications={applications}
              applicationsLoading={applicationsLoading}
              applicationsPage={applicationsPage}
              applicationsPageSize={applicationsPageSize}
              applicationsTotal={applicationsTotal}
              handleOpenReviewApp={handleOpenReviewApp}
              parseAppDocuments={parseAppDocuments}
              parseAppNotes={parseAppNotes}
              pendingAppsCount={pendingAppsCount}
              underReviewAppsCount={underReviewAppsCount}
              waitlistedCount={waitlistedCount}
              onExportCsv={handleExportCsv}
            />
          )}

          {activeTab === "promotion_statement" && (
            <PromotionStatementReport
              schoolId={school?.id || ""}
              schoolName={school?.name}
              periods={reportPeriods}
            />
          )}

          {activeTab === "new_admission" && (
            <ManualAdmissionTab
              gradeLevels={gradeLevels}
              students={students}
              studentsLoading={loading}
              gradeLoadState={
                gradeLevelsError
                  ? "error"
                  : gradeLevelsLoading
                    ? "loading"
                    : gradeLevels.length === 0
                      ? "empty"
                      : "ready"
              }
              onRetryGrades={() => void refetchRegistrar()}
              streamEnforcement={Boolean(school?.streamEnforcement)}
              handleManualAdmissionSubmit={handleManualAdmissionSubmit}
              manualAdmissionForm={manualAdmissionForm}
              setManualAdmissionForm={setManualAdmissionForm}
              submitting={submitting}
            />
          )}
        </motion.div>
      )}

      {/* 1. Drawer: Edit Student Profile */}
      <EditStudentModal
        open={showEditStudentModal}
        gradeLevels={gradeLevels}
        gradeLevelsLoading={gradeLevelsLoading}
        streamEnforcement={Boolean(school?.streamEnforcement)}
        handleSaveStudent={handleSaveStudent}
        setShowEditStudentModal={setShowEditStudentModal}
        setStudentFormData={setStudentFormData}
        studentFormData={studentFormData}
        submitting={submitting}
      />
      {/* 2. Modal: Review Application details & Checklist */}
      {showAppReviewModal && selectedApp && (
        <ApplicationReviewModal
          classrooms={classrooms}
          docsChecklist={docsChecklist}
          evaluationData={evaluationData}
          handleSaveReview={handleSaveReview}
          handleToggleDoc={handleToggleDoc}
          selectedApp={selectedApp}
          selectedClassroomId={selectedClassroomId}
          setEvaluationData={setEvaluationData}
          setSelectedClassroomId={setSelectedClassroomId}
          setShowAppReviewModal={setShowAppReviewModal}
          submitting={submitting}
          handleUploadAdmissionDoc={handleUploadAdmissionDoc}
          handleOpenAdmissionDoc={handleOpenAdmissionDoc}
          handleReviewAdmissionDoc={handleReviewAdmissionDoc}
          handleCompleteEntrance={handleCompleteEntrance}
          handleAssignClassroom={handleAssignClassroom}
          waiveFee={waiveFee}
          setWaiveFee={setWaiveFee}
          waiveDocs={waiveDocs}
          setWaiveDocs={setWaiveDocs}
          entranceFeeAmount={entranceFeeAmount}
          setEntranceFeeAmount={setEntranceFeeAmount}
          handleCreateEntranceFee={handleCreateEntranceFee}
          handleRevealTempPassword={handleRevealTempPassword}
          handleReviewEntrance={handleReviewEntrance}
          handleIssueEntrancePaper={handleIssueEntrancePaper}
          handleRecordEntranceResult={handleRecordEntranceResult}
          handleDecideEntrance={handleDecideEntrance}
          handleVoidEntrancePaper={handleVoidEntrancePaper}
          students={students}
          onPhotoError={setErrorMessage}
          onPhotoSuccess={setSuccessMessage}
        />
      )}
      {enrollCredentials ? (
        <EnrollCredentialsModal
          credentials={enrollCredentials}
          studentName={selectedApp?.studentName}
          onDone={() => {
            setEnrollCredentials(null);
            setWaiveFee(false);
            setWaiveDocs(false);
          }}
        />
      ) : null}
      {showImportModal && school?.id ? (
        <ImportRosterModal
          kind="student"
          open={showImportModal}
          onClose={() => setShowImportModal(false)}
          onDownloadTemplate={() => bulkImportApi.downloadStudentTemplateXlsx(school.id)}
          onPreview={(rows, sourceFileName) =>
            bulkImportApi.previewStudents(school.id, rows, sourceFileName)
          }
          onImport={(rows, sourceFileName) =>
            bulkImportApi.importStudents(school.id, rows, sourceFileName)
          }
          onImported={(result) => {
            refetchRegistrar();
            const message = t("pages:bulkImport.importedStudents", {
              count: result.createdCount ?? result.created.length,
            });
            setSuccessMessage(
              result.failedCount
                ? `${message} · ${t("pages:bulkImport.partialImported", { count: result.failedCount })}`
                : message
            );
            setErrorMessage("");
          }}
        />
      ) : null}
      {/* 3. Drawer: Student Records Dossier & Transcript Management */}
      <StudentDossierModal
        open={Boolean(selectedStudent)}
        dossierTab={dossierTab}
        gradeLevels={gradeLevels}
        isPrintTranscriptMode={isPrintTranscriptMode}
        selectedStudent={selectedStudent}
        setDossierTab={setDossierTab}
        setIsPrintTranscriptMode={setIsPrintTranscriptMode}
        setSelectedStudent={setSelectedStudent}
      />
    </PageShell>
  );
};

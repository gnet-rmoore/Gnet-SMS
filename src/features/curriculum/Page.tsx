import React, { useState, useEffect, useMemo, useCallback } from "react";
import { AnimatePresence } from "motion/react";
import { useParams, useLocation } from "react-router-dom";
import { useAuthStore } from "../../store/authStore";
import { useCurriculumQuery } from "./hooks/useCurriculumQuery";
import { buildSubjectStreamBadges } from "./lib/classStreamScopes";
import { TemplateDrivenSyllabusBuilderModal } from "./components/TemplateDrivenSyllabusBuilderModal";
import { SubjectModal } from "./components/SubjectModal";
import { EditSubjectModal } from "./components/EditSubjectModal";
import { SyllabusViewModal } from "./components/SyllabusViewModal";
import { GradeLevelModal } from "./components/GradeLevelModal";
import { ManageSubjectsModal } from "./components/ManageSubjectsModal";
import { ConceptGuide } from "./components/ConceptGuide";
import { CurriculumViews } from "./components/CurriculumViews";
import { DivisionsPanel } from "./components/DivisionsPanel";
import { ViewTabs } from "./components/ViewTabs";
import { PageHeader } from "./components/PageHeader";
import { usePageActions } from "./hooks/usePageActions";
import { curriculumApi } from "./api";
import { useAcademicCalendarQuery } from "../academic-calendar/hooks/useAcademicCalendarQuery";
import { PageToast, usePageToast } from "../academics-shared/PageToast";
import { resolveSubjectTeacherId } from "../academics-shared/subjectTeacherAssignment";
import { confirmAction } from "../../lib/swal";
import {
  attachClassroomCountsToGradeLevels,
  enrichClassrooms,
} from "../academics-shared/enrichClassrooms";
import { useTranslation } from "react-i18next";
import { CurriculumSetupWizard } from "./components/CurriculumSetupWizard";
import {
  buildTeachingScope,
  createAdminSyllabusFormDefaults,
  createTeacherSyllabusFormDefaults,
  defaultSyllabusFormShell,
} from "./teacherTeachingScope";
import {
  attachCalendarToSyllabusForm,
  syllabusFormFromPlan,
} from "../academics-shared/syllabusCalendar";
import { ListFilterBar, ListPagination } from "../../components/ui";
import { useListFilters, type FilterFieldDef } from "../list-filters";

interface Subject {
  id: string;
  name: string;
  code: string;
  description?: string;
}

interface GradeLevel {
  id: string;
  name: string;
  _count?: {
    classrooms: number;
  };
}

interface SyllabusPlan {
  id: string;
  schoolId: string;
  subjectId: string;
  gradeLevelId: string;
  teacherId: string;
  teacherName: string;
  subjectName: string;
  gradeLevelName: string;
  title: string;
  academicYear: string;
  calendarPatternId?: string | null;
  standardsFramework: string;
  objectives: string;
  units: string;
  textbooks?: string;
  differentiation?: string;
  accommodations?: string;
  gradingCriteria?: string;
  status: string;
  feedback?: string;
  createdAt: string;
  updatedAt: string;
}

export const Curriculum = () => {
  const { t } = useTranslation("pages");
  const { slug } = useParams();
  const { school, accessToken, user } = useAuthStore();
  const schoolLessonPlanTemplate = school?.lessonPlanTemplate || "GNET_DEFAULT";
  const {
    subjects,
    gradeLevels: rawGradeLevels,
    classrooms: rawClassrooms,
    syllabi,
    staff,
    offerings,
    subjectClassScopes,
    loading,
    invalidate: refetchCurriculum,
  } = useCurriculumQuery();
  const { toast, showToast } = usePageToast();
  const requestConfirm = useCallback(
    (opts: {
      title: string;
      message: string;
      confirmLabel?: string;
      danger?: boolean;
    }) =>
      confirmAction({
        title: opts.title,
        text: opts.message,
        confirmText: opts.confirmLabel,
        danger: opts.danger,
      }),
    []
  );

  const classrooms = useMemo(
    () =>
      enrichClassrooms(rawClassrooms || [], {
        subjects,
        gradeLevels: rawGradeLevels,
        staff,
      }),
    [rawClassrooms, subjects, rawGradeLevels, staff]
  );
  const gradeLevels = useMemo(
    () =>
      attachClassroomCountsToGradeLevels(
        (rawGradeLevels || []) as GradeLevel[],
        classrooms
      ),
    [rawGradeLevels, classrooms]
  );

  const [searchTerm, setSearchTerm] = useState("");
  const [showSubjectModal, setShowSubjectModal] = useState(false);
  const [showEditSubjectModal, setShowEditSubjectModal] = useState(false);
  const [editingSubject, setEditingSubject] = useState<any | null>(null);
  const [showGradeModal, setShowGradeModal] = useState(false);
  const [showManageSubjectsModal, setShowManageSubjectsModal] = useState(false);
  const [selectedGradeLevel, setSelectedGradeLevel] = useState<GradeLevel | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [activeView, setActiveView] = useState<"SYLLABI" | "SUBJECTS" | "GRADE_LEVELS">("SYLLABI");
  const [activeDropdown, setActiveDropdown] = useState<string | null>(null);
  const [selectedSubject, setSelectedSubject] = useState<Subject | null>(null);
  const [showConceptGuide, setShowConceptGuide] = useState(false);

  const teachers = (staff || []).filter((s: any) => s.role === "TEACHER");
  const [subjectGradeLevelId, setSubjectGradeLevelId] = useState("");
  const [manuallyEditedCode, setManuallyEditedCode] = useState(false);
  const [newClassGroupName, setNewClassGroupName] = useState("");
  const [newClassGroupTeacherId, setNewClassGroupTeacherId] = useState("");

  const [addSubjectSelectedClassIds, setAddSubjectSelectedClassIds] = useState<string[]>([]);
  const [addSubjectClassTeachers, setAddSubjectClassTeachers] = useState<Record<string, string>>(
    {}
  );

  useEffect(() => {
    if (subjectGradeLevelId) {
      const groups = classrooms.filter(
        (c) => c.gradeLevelId === subjectGradeLevelId && !c.subjectId
      );
      setAddSubjectSelectedClassIds(groups.map((g) => g.id));
      const teachersMap: Record<string, string> = {};
      groups.forEach((g) => {
        teachersMap[g.id] = resolveSubjectTeacherId(g, classrooms, undefined);
      });
      setAddSubjectClassTeachers(teachersMap);
    } else {
      setAddSubjectSelectedClassIds([]);
      setAddSubjectClassTeachers({});
    }
  }, [subjectGradeLevelId, classrooms]);

  const [showSyllabusModal, setShowSyllabusModal] = useState(false);
  const [editingSyllabusId, setEditingSyllabusId] = useState<string | null>(null);
  const [selectedSyllabus, setSelectedSyllabus] = useState<SyllabusPlan | null>(null);
  const location = useLocation();
  const [deepLinkUnitIndex, setDeepLinkUnitIndex] = useState<number | null>(null);
  const [syllabusCoverageById, setSyllabusCoverageById] = useState<Record<string, { plannedCount: number; totalUnits: number }>>({});
  const handledSyllabusDeepLinkRef = React.useRef<string>("");
  // Filter syllabi to show only the one linked from the lesson plan (via ?syllabusId= query param)
  const syllabusFilterId = location.search.includes("syllabusId") 
    ? new URLSearchParams(location.search).get("syllabusId") 
    : null;
  const filteredSyllabi = syllabusFilterId 
    ? (syllabi as any[]).filter((s: any) => String(s.id) === String(syllabusFilterId))
    : (syllabi as any[]);

  useEffect(() => {
    const syllabusList = filteredSyllabi;
    if (!school?.id || !Array.isArray(syllabusList) || syllabusList.length === 0) return;
    const ids = (syllabusList as any[]).map((s: any) => String(s.id)).filter(Boolean).slice(0, 24);
    const missing = ids.filter((id) => !syllabusCoverageById[id]);
    if (missing.length === 0) return;
    let cancelled = false;
    (async () => {
      const results = await Promise.allSettled(missing.map(async (id) => {
        const res = await (curriculumApi as any).fetchSyllabusCoverage(String((school as any).id), id);
        return { id, plannedCount: Number((res as any)?.plannedCount || 0), totalUnits: Number((res as any)?.totalUnits || 0) };
      }));
      if (cancelled) return;
      setSyllabusCoverageById((prev) => {
        const next = { ...prev };
        for (const r of results) {
          if (r.status === "fulfilled") next[(r as any).value.id] = { plannedCount: (r as any).value.plannedCount, totalUnits: (r as any).value.totalUnits };
        }
        return next;
      });
    })();
    return () => { cancelled = true; };
  }, [school?.id, filteredSyllabi, syllabusCoverageById]);
  useEffect(() => {
    const params = new URLSearchParams(location.search || "");
    const syllabusId = params.get("syllabusId");
    const unitIndexRaw = params.get("unitIndex");
    const parsedUnitIndex = unitIndexRaw != null && unitIndexRaw !== "" && Number.isFinite(Number(unitIndexRaw))
      ? Number(unitIndexRaw)
      : null;
    setDeepLinkUnitIndex(parsedUnitIndex);
    if (!syllabusId || !Array.isArray(filteredSyllabi) || filteredSyllabi.length === 0) return;
    const key = `${location.search || ""}`;
    if (handledSyllabusDeepLinkRef.current === key) return;
    const found = (syllabi as any[]).find((s) => String(s.id) === String(syllabusId));
    if (found) {
      handledSyllabusDeepLinkRef.current = key;
      setSelectedSyllabus((prev: any) => (prev?.id === found.id ? prev : (found as any)));
      setShowSyllabusViewModal(true);
    }
  }, [location.search, syllabi]);
  const [showSyllabusViewModal, setShowSyllabusViewModal] = useState(false);
  const [showSetupWizard, setShowSetupWizard] = useState(false);
  const [syllabusFeedback, setSyllabusFeedback] = useState("");
  const [syllabusFilterStatus, setSyllabusFilterStatus] = useState("ALL");
  const [syllabusSearchTerm, setSyllabusSearchTerm] = useState("");

  const { calendar } = useAcademicCalendarQuery();

  const [syllabusForm, setSyllabusForm] = useState(defaultSyllabusFormShell);
  const [templateType, setTemplateType] = useState<string>("GNET_DEFAULT");

  // Sync templateType with school's lesson plan format when modal opens
  useEffect(() => {
    const syncTemplateType = () => {
      setTemplateType(schoolLessonPlanTemplate as any || "GNET_DEFAULT");
    };
    syncTemplateType();
    // Re-sync whenever schoolLessonPlanTemplate changes
    const id = setInterval(syncTemplateType, 2000);
    return () => clearInterval(id);
  }, [schoolLessonPlanTemplate]);

  const [subjectForm, setSubjectForm] = useState({
    name: "",
    code: "",
    description: "",
    streamScope: "ALL",
  });
  const [gradeForm, setGradeForm] = useState({ name: "" });

  const canManage = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA"].includes(user?.role || "");
  const isTeacherSyllabusScope = user?.role === "TEACHER";
  const teachingScope = useMemo(() => {
    if (!isTeacherSyllabusScope) return null;
    return buildTeachingScope(classrooms, user?.id, subjects, gradeLevels);
  }, [isTeacherSyllabusScope, classrooms, user?.id, subjects, gradeLevels]);

  const visibleCurriculumClassrooms = useMemo(() => {
    if (!isTeacherSyllabusScope || !user?.id || !teachingScope) return classrooms;
    const assigned = classrooms.filter((classroom: any) => {
      if (classroom.ownerTeacherId === user.id) return true;
      return classroom.members?.some(
        (member: any) =>
          member.userId === user.id &&
          ["TEACHER", "CO_TEACHER"].includes(member.role)
      );
    });
    const allowedPairs = new Set(
      teachingScope.pairs.map((pair) => `${pair.subjectId}:${pair.gradeLevelId}`)
    );
    return assigned.filter(
      (classroom: any) =>
        !classroom.subjectId ||
        allowedPairs.has(`${classroom.subjectId}:${classroom.gradeLevelId}`)
    );
  }, [classrooms, isTeacherSyllabusScope, teachingScope, user?.id]);

  const visibleCurriculumSubjects = useMemo(() => {
    if (!isTeacherSyllabusScope || !teachingScope) return subjects;
    const allowed = new Set(teachingScope.subjects.map((subject) => subject.id));
    return subjects.filter((subject) => allowed.has(subject.id));
  }, [isTeacherSyllabusScope, subjects, teachingScope]);

  const visibleCurriculumGradeLevels = useMemo(() => {
    if (!isTeacherSyllabusScope || !teachingScope) return gradeLevels;
    const assignedGradeIds = new Set([
      ...teachingScope.gradeLevels.map((grade) => grade.id),
      ...visibleCurriculumClassrooms
        .map((classroom: any) => classroom.gradeLevelId)
        .filter(Boolean),
    ]);
    return gradeLevels.filter((grade) => assignedGradeIds.has(grade.id));
  }, [
    gradeLevels,
    isTeacherSyllabusScope,
    teachingScope,
    visibleCurriculumClassrooms,
  ]);

  const visibleCurriculumOfferings = useMemo(() => {
    if (!isTeacherSyllabusScope || !teachingScope) return offerings;
    const allowed = new Set(
      teachingScope.pairs.map((pair) => `${pair.subjectId}:${pair.gradeLevelId}`)
    );
    return offerings.filter((offering: any) =>
      allowed.has(`${offering.subjectId}:${offering.gradeLevelId}`)
    );
  }, [isTeacherSyllabusScope, offerings, teachingScope]);

  const openNewSyllabusModal = useCallback(() => {
    setEditingSyllabusId(null);
    if (isTeacherSyllabusScope && teachingScope) {
      setSyllabusForm(createTeacherSyllabusFormDefaults(teachingScope.pairs, calendar));
    } else {
      setSyllabusForm(createAdminSyllabusFormDefaults(subjects, gradeLevels, calendar));
    }
    setShowSyllabusModal(true);
  }, [isTeacherSyllabusScope, teachingScope, subjects, gradeLevels, calendar]);

  useEffect(() => {
    if (
      !showSyllabusModal ||
      editingSyllabusId ||
      !calendar?.id ||
      syllabusForm.calendarPatternId
    ) {
      return;
    }

    setSyllabusForm((current) => {
      return attachCalendarToSyllabusForm(current, calendar);
    });
  }, [
    calendar,
    editingSyllabusId,
    setSyllabusForm,
    showSyllabusModal,
    syllabusForm.calendarPatternId,
  ]);

  const openEditSyllabusModal = useCallback(
    (plan: SyllabusPlan) => {
      setEditingSyllabusId(plan.id);
      setSyllabusForm(syllabusFormFromPlan(plan, calendar));
      setShowSyllabusViewModal(false);
      setShowSyllabusModal(true);
    },
    [calendar]
  );

  const closeSyllabusModal = useCallback(() => {
    setShowSyllabusModal(false);
    setEditingSyllabusId(null);
  }, []);

  const {
    handleAddObjective,
    handleObjectiveChange,
    handleRemoveObjective,
    handleAddUnit,
    handleUnitChange,
    handleUnitPeriodChange,
    handleRemoveUnit,
    handleAddCriteria,
    handleCriteriaChange,
    handleRemoveCriteria,
    handleReimportCalendarWeights,
    handleCustomizeWeights,
    handleLoadSyllabusTemplate,
    handleGenerateAiSyllabus,
    handleCreateSyllabus,
    handleUpdateSyllabusStatus,
    handleDeleteSyllabus,
    handleNameChange,
    handleCreateSubject,
    handleSeedGradeLevels,
    handleCreateGradeLevel,
    handleCreateClassGroupInline,
    handleAddSubjectToClassGroup,
    handleToggleOffering,
    handleSyncOfferingsToRooms,
    handleBackfillCurriculumLinks,
    handleUpdateSubject,
    handleDeleteSubject,
    handleDeleteGradeLevel,
    handleUpdateGradeLevel,
  } = usePageActions({
    school,
    accessToken,
    user,
    subjects,
    gradeLevels,
    classrooms,
    offerings,
    refetchCurriculum,
    syllabusForm,
    setSyllabusForm,
    setSubmitting,
    setShowSyllabusModal,
    setShowSyllabusViewModal,
    setSyllabusFeedback,
    subjectForm,
    setSubjectForm,
    manuallyEditedCode,
    setManuallyEditedCode,
    subjectGradeLevelId,
    setSubjectGradeLevelId,
    addSubjectSelectedClassIds,
    setAddSubjectSelectedClassIds,
    addSubjectClassTeachers,
    setAddSubjectClassTeachers,
    setShowSubjectModal,
    gradeForm,
    setGradeForm,
    setShowGradeModal,
    selectedGradeLevel,
    newClassGroupName,
    setNewClassGroupName,
    newClassGroupTeacherId,
    setNewClassGroupTeacherId,
    showToast,
    requestConfirm,
    calendar,
    editingSyllabusId,
    setEditingSyllabusId,
  });

  const filterFields: FilterFieldDef[] = useMemo(
    () => [
      {
        key: "search",
        label: t("common:search"),
        type: "text",
        primary: true,
        placeholder: t("curriculum.searchPlaceholder"),
      },
    ],
    [t]
  );
  const filters = useListFilters({ fields: filterFields, syncUrl: true, defaultPageSize: 12 });

  const normalizedQuery = filters.committedQ.trim().toLowerCase();
  const filteredSubjects = visibleCurriculumSubjects.filter(
    (sub) =>
      !normalizedQuery ||
      sub.name.toLowerCase().includes(normalizedQuery) ||
      sub.code.toLowerCase().includes(normalizedQuery)
  );

  /**
   * Badge per subject: only the stream rules actually applied to its classes.
   * The subject default is a label, so it never renders a badge on its own.
   */
  const subjectStreamBadges = useMemo(
    () => buildSubjectStreamBadges(subjects, subjectClassScopes),
    [subjects, subjectClassScopes]
  );

  const totalSyllabi = filteredSyllabi.length;
  const totalSubjects = filteredSubjects.length;
  const totalGradeLevels = visibleCurriculumGradeLevels.length;
  const totalClassrooms = classrooms.length;

  return (
    <div className="max-w-6xl mx-auto space-y-8 w-full min-w-0 pb-16">
      <PageToast toast={toast} />

      <PageHeader
        canManage={canManage}
        setShowConceptGuide={setShowConceptGuide}
        setShowGradeModal={setShowGradeModal}
        setShowSubjectModal={setShowSubjectModal}
        showConceptGuide={showConceptGuide}
        slug={slug}
        title={t("curriculum.title")}
        subtitle={t("curriculum.subtitle")}
      />

      <ConceptGuide
        setShowConceptGuide={setShowConceptGuide}
        showConceptGuide={showConceptGuide}
        slug={slug}
        isTeacher={user?.role === "TEACHER"}
      />

      <ViewTabs activeView={activeView} setActiveView={setActiveView} />

      <div className="rounded-[32px] border border-slate-200 bg-white p-4 sm:p-6 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)]">
        <ListFilterBar
          fields={[{ key: "search", label: t("common:search"), type: "text", primary: true, placeholder: t("curriculum.searchPlaceholder") }]}
          q={filters.committedQ}
          onSearchChange={filters.setQ}
          values={filters.values}
          onValueChange={filters.setValue}
          onClear={filters.clear}
          shownCount={
            activeView === "SYLLABI" ? totalSyllabi :
            activeView === "SUBJECTS" ? totalSubjects :
            activeView === "GRADE_LEVELS" ? totalGradeLevels :
            totalClassrooms
          }
        />
      </div>

      {loading ? (
        <div className="h-64 rounded-[32px] bg-slate-100 animate-pulse" />
      ) : (
        <>
          {activeView === "GRADE_LEVELS" && school?.id && canManage && (
            <DivisionsPanel
              schoolId={school.id}
              gradeLevels={gradeLevels}
              onGradesChanged={() => void refetchCurriculum?.()}
              showToast={showToast}
            />
          )}
          <CurriculumViews
          activeDropdown={activeDropdown}
          activeView={activeView}
          canManage={canManage}
          classrooms={visibleCurriculumClassrooms}
          offerings={visibleCurriculumOfferings}
          filteredSubjects={filteredSubjects}
          subjectStreamBadges={subjectStreamBadges}
          gradeLevels={visibleCurriculumGradeLevels}
          handleBackfillCurriculumLinks={handleBackfillCurriculumLinks}
          handleDeleteGradeLevel={handleDeleteGradeLevel}
          handleDeleteSubject={handleDeleteSubject}
          handleDeleteSyllabus={handleDeleteSyllabus}
            handleSeedGradeLevels={handleSeedGradeLevels}
            handleUpdateGradeLevel={handleUpdateGradeLevel}
            setEditingSubject={setEditingSubject}
            setShowEditSubjectModal={setShowEditSubjectModal}
            onOpenNewSyllabusModal={openNewSyllabusModal}
            onOpenSetupWizard={() => setShowSetupWizard(true)}
submitting={submitting}
            syllabi={filteredSyllabi}
            syllabusFilterStatus={syllabusFilterStatus}
            syllabusSearchTerm={syllabusSearchTerm}
            user={user}
            syllabusCoverageById={syllabusCoverageById}
          />

          {!loading &&
            ((activeView === "SYLLABI" && totalSyllabi > 0) ||
            (activeView === "SUBJECTS" && totalSubjects > 0) ||
            (activeView === "GRADE_LEVELS" && totalGradeLevels > 0) ? (
              <ListPagination
                total={
                  activeView === "SYLLABI" ? totalSyllabi :
                  activeView === "SUBJECTS" ? totalSubjects :
                  totalGradeLevels
                }
                page={filters.page}
                pageSize={filters.pageSize}
                onPageChange={filters.setPage}
                onPageSizeChange={filters.setPageSize}
                className="rounded-2xl border border-slate-200 bg-white"
              />
            ) : null)}
        </>
      )}

      <AnimatePresence>
        {showSubjectModal && (
          <SubjectModal
            addSubjectClassTeachers={addSubjectClassTeachers}
            addSubjectSelectedClassIds={addSubjectSelectedClassIds}
            classrooms={classrooms}
            gradeLevels={gradeLevels}
            handleCreateSubject={handleCreateSubject}
            handleNameChange={handleNameChange}
            setAddSubjectClassTeachers={setAddSubjectClassTeachers}
            setAddSubjectSelectedClassIds={setAddSubjectSelectedClassIds}
            setManuallyEditedCode={setManuallyEditedCode}
            setShowSubjectModal={setShowSubjectModal}
            setSubjectForm={setSubjectForm}
            setSubjectGradeLevelId={setSubjectGradeLevelId}
            subjectForm={subjectForm}
            subjectGradeLevelId={subjectGradeLevelId}
            submitting={submitting}
            teachers={teachers}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showGradeModal && (
          <GradeLevelModal
            gradeForm={gradeForm}
            handleCreateGradeLevel={handleCreateGradeLevel}
            setGradeForm={setGradeForm}
            setShowGradeModal={setShowGradeModal}
            submitting={submitting}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {showEditSubjectModal && (
          <EditSubjectModal
            subject={editingSubject}
            handleUpdateSubject={handleUpdateSubject}
            setShowEditSubjectModal={(v) => {
              setShowEditSubjectModal(v);
              if (!v) setEditingSubject(null);
            }}
            submitting={submitting}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {showManageSubjectsModal && selectedGradeLevel && (
          <ManageSubjectsModal
            classrooms={classrooms}
            handleCreateClassGroupInline={handleCreateClassGroupInline}
            handleToggleOffering={handleToggleOffering}
            handleSyncOfferingsToRooms={handleSyncOfferingsToRooms}
            newClassGroupName={newClassGroupName}
            newClassGroupTeacherId={newClassGroupTeacherId}
            offerings={offerings}
            selectedGradeLevel={selectedGradeLevel}
            setNewClassGroupName={setNewClassGroupName}
            setNewClassGroupTeacherId={setNewClassGroupTeacherId}
            setShowManageSubjectsModal={setShowManageSubjectsModal}
            showToast={showToast}
            subjects={visibleCurriculumSubjects}
            submitting={submitting}
            teachers={teachers}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showSyllabusModal && (
          <TemplateDrivenSyllabusBuilderModal open={showSyllabusModal} onClose={() => setShowSyllabusModal(false)}
            gradeLevels={gradeLevels}
            handleAddCriteria={handleAddCriteria}
            handleAddObjective={handleAddObjective}
            handleAddUnit={handleAddUnit}
            handleCreateSyllabus={handleCreateSyllabus}
            handleCriteriaChange={handleCriteriaChange}
            handleLoadSyllabusTemplate={handleLoadSyllabusTemplate}
            handleObjectiveChange={handleObjectiveChange}
            handleRemoveCriteria={handleRemoveCriteria}
            handleRemoveObjective={handleRemoveObjective}
            handleRemoveUnit={handleRemoveUnit}
            handleUnitChange={handleUnitChange}
            handleUnitPeriodChange={handleUnitPeriodChange}
            handleReimportCalendarWeights={handleReimportCalendarWeights}
            handleCustomizeWeights={handleCustomizeWeights}
            calendar={calendar}
            calendarSettingsPath={slug ? `/${slug}/settings/academic-calendar` : ""}
            isTeacherScoped={isTeacherSyllabusScope}
            teachingScope={teachingScope}
            classroomsPath={slug ? `/${slug}/classrooms` : ""}
            setShowSyllabusModal={closeSyllabusModal}
            editingSyllabusId={editingSyllabusId}
            setSyllabusForm={setSyllabusForm}
            templateType={templateType}
            setTemplateType={setTemplateType}
            fullscreen
            subjects={subjects}
            submitting={submitting}
            syllabusForm={syllabusForm}
          />
        )}
      </AnimatePresence>

      <SyllabusViewModal
        open={showSyllabusViewModal && Boolean(selectedSyllabus)}
        canManage={canManage}
        calendar={calendar}
        handleUpdateSyllabusStatus={handleUpdateSyllabusStatus}
        onEditSyllabus={openEditSyllabusModal}
        selectedSyllabus={selectedSyllabus}
        setShowSyllabusViewModal={setShowSyllabusViewModal}
        setSyllabusFeedback={setSyllabusFeedback}
        submitting={submitting}
        syllabusFeedback={syllabusFeedback}
        user={user}
        classrooms={classrooms}
        highlightUnitIndex={deepLinkUnitIndex}
      />

      <CurriculumSetupWizard
        open={showSetupWizard}
        onClose={() => setShowSetupWizard(false)}
        onComplete={() => {
          void (async () => {
            try {
              await refetchCurriculum?.();
            } catch {}
          })();
          showToast("Setup wizard completed", "success");
        }}
      />
    </div>
  );
};

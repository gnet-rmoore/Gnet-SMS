import React, { useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import {
  UserPlus,
  Plus,
  Edit,
  KeyRound,
  Trash2,
  CheckCircle2,
  XCircle,
  Upload,
  School,
  Search,
  Check,
  Users,
  GraduationCap,
  Info,
  LogIn,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuthStore } from "../../store/authStore";
import { motion, AnimatePresence } from "motion/react";
import { AddStaffModal } from "../../features/staff-management/components/AddStaffModal";
import { ImpersonateTeacherModal } from "../../features/staff-management/components/ImpersonateTeacherModal";
import { impersonationApi } from "../../features/impersonation/api";
import { StaffPhotoField } from "../../features/staff-management/components/StaffPhotoField";
import { ImportRosterModal } from "../../features/bulk-import/ImportRosterModal";
import { bulkImportApi } from "../../features/bulk-import/api";
import { STAFF_CREATE_ROLES, staffRoleLabel } from "../../constants/roles";
import { CUSTOM_ROLE_VALUE_PREFIX, resolveRoleLabel } from "../../lib/roleAccess";
import { roleAccessApi, type CustomRole } from "../../features/role-access/api";
import { confirmAction } from "../../lib/swal";
import { UserAvatar } from "../../components/UserAvatar";
import { TemporaryPasswordRevealModal } from "../../components/TemporaryPasswordRevealModal";
import { canAdminResetPassword } from "../../lib/passwordResetPolicy";
import { hasCapabilityOrRole } from "../../lib/capabilities";
import { translateApiError } from "../../i18n/apiErrors";
import { ListFilterBar, ListPagination, DataTable, dataTableClass, Button, DetailDrawerShell } from "../../components/ui";
import { useListFilters, type FilterFieldDef } from "../../features/list-filters";
import {
  canonicalGradeName,
  subjectRoomLabel,
} from "../../features/academics-shared/gradeSubjectLabels";

export const StaffManagement = () => {
  const { t } = useTranslation(["pages", "common"]);
  const navigate = useNavigate();
  const { school, accessToken, user, capabilities, beginImpersonation, impersonation } =
    useAuthStore();
  const [staffList, setStaffList] = useState<any[]>([]);
  const [staffTotal, setStaffTotal] = useState(0);
  const [customRoles, setCustomRoles] = useState<CustomRole[]>([]);
  const [classrooms, setClassrooms] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showTeacherImportModal, setShowTeacherImportModal] = useState(false);
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [assignSearch, setAssignSearch] = useState("");
  const [selectedStaff, setSelectedStaff] = useState<any>(null);
  const [assignData, setAssignData] = useState({
    classroomId: "",
    role: "TEACHER",
  });
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: "success" | "error" | "info" } | null>(
    null
  );

  const [showEditModal, setShowEditModal] = useState(false);
  const [showTemporaryPasswordModal, setShowTemporaryPasswordModal] = useState(false);
  const [temporaryPasswordTarget, setTemporaryPasswordTarget] = useState<any | null>(null);
  const [impersonateTarget, setImpersonateTarget] = useState<any | null>(null);
  const [startingImpersonation, setStartingImpersonation] = useState(false);
  const [showViewDetailsDrawer, setShowViewDetailsDrawer] = useState(false);
  const [selectedViewStaff, setSelectedViewStaff] = useState<any>(null);
  const [editFormData, setEditFormData] = useState({
    id: "",
    name: "",
    email: "",
    role: "TEACHER",
    phone: "",
    address: "",
    dob: "",
    gender: "",
    joiningDate: "",
    isActive: true,
    photoUrl: "",
    newPassword: "",
    confirmPassword: "",
    mustChangePassword: true,
  });

  const filterFields: FilterFieldDef[] = useMemo(
    () => [
      {
        key: "role",
        label: t("common:role"),
        type: "enum",
        primary: true,
        allLabel: t("common:all"),
        options: [
          ...STAFF_CREATE_ROLES.map((r) => ({ value: r, label: staffRoleLabel(r) })),
          ...customRoles
            .filter((r) => r.isActive)
            .map((r) => ({
              value: `${CUSTOM_ROLE_VALUE_PREFIX}${r.id}`,
              label: `${r.name} (custom)`,
            })),
        ],
      },
      {
        key: "isActive",
        label: t("pages:staff.directory.colStatus"),
        type: "enum",
        primary: true,
        allLabel: t("common:all"),
        options: [
          { value: "true", label: t("common:active") },
          { value: "false", label: t("common:inactive") },
        ],
      },
    ],
    [t, customRoles]
  );

  const filters = useListFilters({ fields: filterFields, syncUrl: true });

  const canManage =
    user?.role === "SCHOOL_ADMIN" ||
    user?.role === "PRINCIPAL" ||
    user?.role === "VPA" ||
    user?.role === "IT_ADMIN";
  // Independent from canManage: VPI and custom roles are not in that list.
  // Super Admin uses the platform impersonation tools, not this school action.
  const canImpersonate =
    !impersonation &&
    user?.role !== "SUPER_ADMIN" &&
    hasCapabilityOrRole(
      capabilities,
      "action.impersonate.teacher",
      ["SCHOOL_ADMIN", "PRINCIPAL", "VPI"],
      user?.role
    );
  const canImportStaff =
    user?.role === "SCHOOL_ADMIN" ||
    user?.role === "PRINCIPAL" ||
    user?.role === "VPA" ||
    user?.role === "SUPER_ADMIN";
  const canImportTeachers = hasCapabilityOrRole(
    capabilities,
    "action.bulk_import.roster",
    ["SCHOOL_ADMIN", "PRINCIPAL", "VPA", "SUPER_ADMIN"],
    user?.role
  );
  const canChangeRoles = user?.role === "SCHOOL_ADMIN";
  const canResetPasswords = user?.role === "SCHOOL_ADMIN" || user?.role === "IT_ADMIN";
  const canRevealTemporaryPassword = hasCapabilityOrRole(
    capabilities,
    "action.users.reveal_temporary_password",
    ["SCHOOL_ADMIN", "PRINCIPAL", "REGISTRAR", "IT_ADMIN", "SUPER_ADMIN"],
    user?.role
  );
  const showPasswordReset =
    canResetPasswords &&
    canAdminResetPassword(
      user ? { id: user.id, role: user.role, schoolId: school?.id } : null,
      { id: editFormData.id, role: editFormData.role }
    );

  const assignmentsByStaff = useMemo(() => {
    const map = new Map<string, Array<{ classroomId: string; classroomName: string; role: string }>>();
    for (const room of classrooms) {
      const members = Array.isArray(room?.members) ? room.members : [];
      for (const member of members) {
        const staffId = member?.userId;
        if (!staffId) continue;
        const list = map.get(staffId) || [];
        if (!list.some((item) => item.classroomId === room.id)) {
          list.push({
            classroomId: room.id,
            classroomName: room.name || "",
            role: member.role || "TEACHER",
          });
        }
        map.set(staffId, list);
      }
    }
    return map;
  }, [classrooms]);

  const classroomRoleLabel = (role: string) =>
    role === "CO_TEACHER"
      ? t("pages:staff.directory.coTeacher")
      : role === "ASSISTANT"
        ? t("pages:staff.directory.assistant")
        : t("pages:staff.directory.leadTeacher");

  const classroomDisplayLabel = (room: any) =>
    `${subjectRoomLabel(room.name, room.subject?.name)}${
      room.gradeLevel?.name ? ` (${canonicalGradeName(room.gradeLevel.name)})` : ""
    }`;

  const assignRoleOptions = [
    {
      value: "TEACHER",
      label: t("pages:staff.directory.leadTeacher"),
      icon: GraduationCap,
    },
    {
      value: "CO_TEACHER",
      label: t("pages:staff.directory.coTeacher"),
      icon: Users,
    },
    {
      value: "ASSISTANT",
      label: t("pages:staff.directory.assistant"),
      icon: UserPlus,
    },
  ];

  const selectedAssignments = selectedStaff
    ? assignmentsByStaff.get(selectedStaff.id) || []
    : [];
  const assignedClassroomIds = new Set(selectedAssignments.map((item) => item.classroomId));
  const assignableClassrooms = classrooms.filter((room) => !assignedClassroomIds.has(room.id));
  const assignSearchTerm = assignSearch.trim().toLowerCase();
  const filteredAssignableClassrooms = assignSearchTerm
    ? assignableClassrooms.filter((room) =>
        `${classroomDisplayLabel(room)} ${room.subject?.name || ""} ${room.gradeLevel?.name || ""}`
          .toLowerCase()
          .includes(assignSearchTerm)
      )
    : assignableClassrooms;
  const selectedAssignClassroom =
    assignableClassrooms.find((room) => room.id === assignData.classroomId) || null;

  const showToast = (message: string, type: "success" | "error" | "info" = "success") => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3500);
  };

  const handleImpersonate = async (reason: string, minutes: number) => {
    if (!impersonateTarget || !school) return;
    setStartingImpersonation(true);
    try {
      const data = await impersonationApi.impersonateTeacher(
        school.id,
        impersonateTarget.id,
        { reason, minutes }
      );
      beginImpersonation({
        accessToken: data.accessToken,
        user: data.user,
        school: data.school,
        capabilities: data.capabilities,
        entitlements: data.entitlements,
        quotas: data.quotas,
        reason: data.reason,
        expiresAt: data.expiresAt,
        impersonationId: data.impersonationId,
        endPath: `/api/schools/${school.id}/impersonation/end`,
        // Staff lives under /:schoolSlug/* - a bare "/staff" would be parsed
        // as a school slug after the operator session is restored.
        returnTo: `/${school.slug}/staff`,
      });
      setImpersonateTarget(null);
      navigate(`/${data.school.slug}/dashboard`);
    } catch (err: any) {
      showToast(err?.message || "Failed to start impersonation", "error");
    } finally {
      setStartingImpersonation(false);
    }
  };

  const openAssignDrawer = (staff: any) => {
    setSelectedStaff(staff);
    setAssignData({ classroomId: "", role: "TEACHER" });
    setAssignSearch("");
    setShowAssignModal(true);
  };

  const closeAssignDrawer = () => {
    if (submitting) return;
    setShowAssignModal(false);
    setAssignSearch("");
    setAssignData({ classroomId: "", role: "TEACHER" });
  };

  const handleOpenEdit = (staff: any) => {
    setEditFormData({
      id: staff.id,
      name: staff.name || "",
      email: staff.email || "",
      role: staff.role || "TEACHER",
      phone: staff.phone || "",
      address: staff.address || "",
      dob: staff.dob ? String(staff.dob).slice(0, 10) : "",
      gender: staff.gender || "",
      joiningDate: staff.joiningDate ? String(staff.joiningDate).slice(0, 10) : "",
      isActive: staff.isActive !== undefined ? staff.isActive : true,
      photoUrl: staff.photoUrl || "",
      newPassword: "",
      confirmPassword: "",
      mustChangePassword: true,
    });
    setShowEditModal(true);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    const resetting =
      canAdminResetPassword(
        user ? { id: user.id, role: user.role, schoolId: school?.id } : null,
        { id: editFormData.id, role: editFormData.role }
      ) && editFormData.newPassword.trim().length > 0;

    if (resetting) {
      if (editFormData.newPassword.trim().length < 8) {
        showToast(t("pages:staff.passwordMinLength"), "error");
        return;
      }
      if (editFormData.newPassword !== editFormData.confirmPassword) {
        showToast(t("pages:staff.passwordsMismatch"), "error");
        return;
      }
    }

    setSubmitting(true);
    try {
      const response = await fetch(`/api/users/${editFormData.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          name: editFormData.name,
          email: editFormData.email,
          ...(canChangeRoles ? { role: editFormData.role } : {}),
          phone: editFormData.phone || undefined,
          address: editFormData.address || undefined,
          dob: editFormData.dob || undefined,
          gender: editFormData.gender || undefined,
          joiningDate: editFormData.joiningDate || undefined,
          isActive: editFormData.isActive,
          photoUrl: editFormData.photoUrl || null,
          ...(resetting
            ? {
                password: editFormData.newPassword.trim(),
                mustChangePassword: editFormData.mustChangePassword,
              }
            : {}),
        }),
      });

      if (response.ok) {
        setShowEditModal(false);
        showToast(t("pages:staff.toast.updated"));
        fetchData();
      } else {
        const data = await response.json();
        showToast(translateApiError(data) || data.error || t("pages:staff.toast.updateFailed"), "error");
      }
    } catch (error) {
      console.error("Failed to update staff:", error);
      showToast(t("pages:staff.toast.updateError"), "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteStaff = async (staffId: string) => {
    const ok = await confirmAction({
      title: t("pages:staff.confirm.deleteTitle"),
      text: t("pages:staff.confirm.deleteText"),
      confirmText: t("common:delete"),
      danger: true,
    });
    if (!ok) return;
    try {
      const response = await fetch(`/api/users/${staffId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (response.ok) {
        showToast(t("pages:staff.toast.removed"), "info");
        fetchData();
      } else {
        const data = await response.json();
        showToast(data.error || t("pages:staff.toast.deleteFailed"), "error");
      }
    } catch (error) {
      console.error("Failed to delete staff:", error);
      showToast(t("pages:staff.toast.deleteError"), "error");
    }
  };

  const fetchData = async () => {
    try {
      const staffParams = new URLSearchParams();
      if (filters.committedQ) staffParams.set("q", filters.committedQ);
      if (filters.values.role) staffParams.set("role", filters.values.role);
      if (filters.values.isActive) staffParams.set("isActive", filters.values.isActive);
      staffParams.set("page", String(filters.page));
      staffParams.set("pageSize", String(filters.pageSize));
      const staffQuery = staffParams.toString();

      const [staffRes, classRes, rolesRes] = await Promise.all([
        fetch(`/api/schools/${school?.id}/staff${staffQuery ? `?${staffQuery}` : ""}`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
        fetch(`/api/schools/${school?.id}/classrooms`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
        school?.id
          ? roleAccessApi.listCustomRoles(school.id).catch(() => ({ roles: [] }))
          : Promise.resolve({ roles: [] }),
      ]);

      if (staffRes.ok) {
        const data = await staffRes.json();
        const items = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
        setStaffList(items);
        setStaffTotal(Array.isArray(data) ? data.length : Number(data?.total) || items.length);
      }
      if (classRes.ok) setClassrooms(await classRes.json());
      setCustomRoles(Array.isArray(rolesRes?.roles) ? rolesRes.roles : []);
    } catch (error) {
      console.error("Failed to fetch data:", error);
      showToast(t("pages:staff.toast.loadFailed"), "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (school?.id) {
      fetchData();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [school?.id, filters.committedQ, filters.values.role, filters.values.isActive, filters.page, filters.pageSize]);

  const handleAddStaff = async (payload: Record<string, unknown>) => {
    setSubmitting(true);
    try {
      const response = await fetch(`/api/schools/${school?.id}/staff`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || t("pages:staff.addFailed"));
      }
      await fetchData();
      showToast(t("pages:staff.toast.added"));
      return data as { temporaryPassword?: string; employeeId?: string };
    } finally {
      setSubmitting(false);
    }
  };

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStaff || !assignData.classroomId) return;
    setSubmitting(true);
    try {
      const response = await fetch(`/api/classrooms/${assignData.classroomId}/members`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          userId: selectedStaff.id,
          role: assignData.role,
        }),
      });

      if (response.ok) {
        const previousAssignments = (assignmentsByStaff.get(selectedStaff.id) || []).filter(
          (item) => item.role === assignData.role && item.classroomId !== assignData.classroomId
        );

        let removalFailed = false;
        for (const item of previousAssignments) {
          const removeResponse = await fetch(
            `/api/classrooms/${item.classroomId}/members/${selectedStaff.id}`,
            {
              method: "DELETE",
              headers: { Authorization: `Bearer ${accessToken}` },
            }
          );
          if (!removeResponse.ok) removalFailed = true;
        }

        setShowAssignModal(false);
        setAssignSearch("");
        fetchData();
        setAssignData({ classroomId: "", role: "TEACHER" });

        if (removalFailed) {
          showToast(t("pages:staff.toast.reassignFailed"), "error");
        } else {
          showToast(
            previousAssignments.length > 0
              ? t("pages:staff.toast.reassigned")
              : t("pages:staff.toast.assigned")
          );
        }
      } else {
        const data = await response.json();
        showToast(data.error || t("pages:staff.toast.assignFailed"), "error");
      }
    } catch (error: any) {
      console.error("Failed to assign staff:", error);
      showToast(t("pages:staff.toast.assignError"), "error");
    } finally {
      setSubmitting(false);
    }
  };

  const filteredStaff = [...staffList].sort((a: any, b: any) =>
    String(a.name || "").localeCompare(String(b.name || ""), undefined, { sensitivity: "base" })
  );

  const fieldClass =
    "w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500 text-sm font-medium";

  return (
    <div className="max-w-6xl mx-auto space-y-8 w-full min-w-0">
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: -15 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -15 }}
            transition={{ duration: 0.2 }}
            className={`fixed top-6 right-6 z-[110] flex items-center gap-3 px-5 py-4 rounded-2xl border text-sm font-bold shadow-[0_4px_20px_rgb(0,0,0,0.08)] ${
              toast.type === "success"
                ? "bg-emerald-50 text-emerald-800 border-emerald-100"
                : toast.type === "error"
                  ? "bg-rose-50 text-rose-800 border-rose-100"
                  : "bg-indigo-50 text-indigo-800 border-indigo-100"
            }`}
          >
            {toast.type === "success" ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600" />
            ) : toast.type === "error" ? (
              <XCircle className="w-5 h-5 text-rose-600" />
            ) : (
              <CheckCircle2 className="w-5 h-5 text-indigo-600" />
            )}
            <span>{toast.message}</span>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 font-dashboard">
            {user?.role === "SECURITY"
              ? t("pages:staff.titleDirectory")
              : user?.role === "ATHLETICS_DIRECTOR"
                ? t("pages:staff.titleCoaches")
                : t("pages:staff.title")}
          </h1>
          <p className="text-slate-500 font-medium">
            {user?.role === "SECURITY"
              ? t("pages:staff.subtitleView")
              : user?.role === "ATHLETICS_DIRECTOR"
                ? t("pages:staff.subtitleCoaches")
                : t("pages:staff.subtitle")}
          </p>
        </div>
        {(canManage || canImportStaff || canImportTeachers) && (
          <div className="flex flex-col sm:flex-row gap-2">
            {canImportStaff && (
              <button
                type="button"
                onClick={() => setShowImportModal(true)}
                className="flex items-center gap-2 px-6 py-3 bg-white hover:bg-slate-50 text-slate-800 border border-slate-200 rounded-xl text-sm font-bold transition-colors"
              >
                <Upload className="w-5 h-5" />
                {t("pages:staff.import")}
              </button>
            )}
            {canImportStaff && canImportTeachers && (
              <button
                type="button"
                onClick={() => setShowTeacherImportModal(true)}
                className="flex items-center gap-2 px-6 py-3 bg-white hover:bg-slate-50 text-slate-800 border border-slate-200 rounded-xl text-sm font-bold transition-colors"
              >
                <Upload className="w-5 h-5" />
                {t("pages:bulkImport.titleTeachers")}
              </button>
            )}
            {canManage && (
              <button
                type="button"
                onClick={() => setShowModal(true)}
                className="flex items-center gap-2 px-6 py-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm font-bold transition-colors"
              >
                <UserPlus className="w-5 h-5" />
                {t("pages:staff.add")}
              </button>
            )}
          </div>
        )}
      </div>

      <AnimatePresence>
        {showImportModal && school?.id ? (
          <ImportRosterModal
            kind="staff"
            open={showImportModal}
            onClose={() => setShowImportModal(false)}
            onDownloadTemplate={() => bulkImportApi.downloadStaffTemplateXlsx(school.id)}
            onPreview={(rows, sourceFileName) =>
              bulkImportApi.previewStaff(school.id, rows, sourceFileName)
            }
            onImport={(rows, sourceFileName) =>
              bulkImportApi.importStaff(school.id, rows, sourceFileName)
            }
            onImported={(result) => {
              fetchData();
              const message = t("pages:bulkImport.importedStaff", {
                count: result.createdCount ?? result.created.length,
              });
              showToast(
                result.failedCount
                  ? `${message} · ${t("pages:bulkImport.partialImported", { count: result.failedCount })}`
                  : message,
                "success"
              );
            }}
          />
        ) : null}
        {showTeacherImportModal && school?.id ? (
          <ImportRosterModal
            kind="teacher"
            open={showTeacherImportModal}
            onClose={() => setShowTeacherImportModal(false)}
            onDownloadTemplate={() => bulkImportApi.downloadTeacherTemplateXlsx(school.id)}
            onPreview={(rows, sourceFileName) =>
              bulkImportApi.previewTeachers(school.id, rows, sourceFileName)
            }
            onImport={(rows, sourceFileName) =>
              bulkImportApi.importTeachers(school.id, rows, sourceFileName)
            }
            onImported={(result) => {
              fetchData();
              const message = t("pages:bulkImport.importedTeachers", {
                count: result.createdCount ?? result.created.length,
              });
              showToast(
                result.failedCount
                  ? `${message} · ${t("pages:bulkImport.partialImported", { count: result.failedCount })}`
                  : message,
                "success"
              );
            }}
          />
        ) : null}
      </AnimatePresence>

      <AnimatePresence>
        {showModal && (
          <AddStaffModal
            open={showModal}
            submitting={submitting}
            customRoles={customRoles}
            onClose={() => setShowModal(false)}
            onSubmit={handleAddStaff}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {impersonateTarget && (
          <ImpersonateTeacherModal
            teacher={{
              id: impersonateTarget.id,
              name: impersonateTarget.name || "Teacher",
              email: impersonateTarget.email,
            }}
            busy={startingImpersonation}
            onClose={() => setImpersonateTarget(null)}
            onConfirm={handleImpersonate}
          />
        )}
      </AnimatePresence>

      <DetailDrawerShell
        open={showAssignModal}
        onClose={closeAssignDrawer}
        eyebrow={t("pages:staff.directory.colClass")}
        title={t("pages:staff.directory.assignToClass")}
        subtitle={
          selectedStaff
            ? `${selectedStaff.name}${selectedStaff.email ? ` · ${selectedStaff.email}` : ""}`
            : t("pages:staff.directory.assignSubtitle")
        }
        headerLead={
          selectedStaff ? (
            <UserAvatar
              userId={selectedStaff.id}
              name={selectedStaff.name}
              photoUrl={selectedStaff.photoUrl}
              size="lg"
              rounded="2xl"
            />
          ) : undefined
        }
        badge={
          selectedStaff ? (
            <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-bold text-slate-200">
              {resolveRoleLabel(selectedStaff.role, customRoles)}
            </span>
          ) : undefined
        }
        footer={
          <div className="flex w-full flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="hidden text-xs font-medium text-slate-500 sm:block">
              {t("pages:staff.directory.assignSubtitle")}
            </p>
            <div className="flex flex-col-reverse gap-3 sm:flex-row">
              <Button
                type="button"
                variant="secondary"
                onClick={closeAssignDrawer}
                disabled={submitting}
              >
                {t("common:cancel")}
              </Button>
              <Button
                type="submit"
                form="assign-staff-form"
                loading={submitting}
                disabled={!assignData.classroomId || assignableClassrooms.length === 0}
              >
                {submitting
                  ? t("pages:staff.directory.assigning")
                  : t("pages:staff.directory.assign")}
              </Button>
            </div>
          </div>
        }
      >
        {selectedStaff ? (
          <form id="assign-staff-form" onSubmit={handleAssign} className="space-y-6">
            <div className="grid gap-5 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
              <aside className="space-y-4">
                <section className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-slate-500">
                      <School className="h-4 w-4 text-indigo-500" />
                      {t("pages:staff.directory.currentAssignment")}
                    </div>
                    <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-600">
                      {selectedAssignments.length}
                    </span>
                  </div>

                  <div className="mt-3 space-y-2">
                    {selectedAssignments.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-slate-200 bg-white p-4 text-sm font-medium text-slate-500">
                        {t("pages:staff.directory.notAssigned")}
                      </div>
                    ) : (
                      selectedAssignments.map((item) => (
                        <div
                          key={item.classroomId}
                          className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-3"
                        >
                          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-indigo-50 text-indigo-600">
                            <School className="h-4 w-4" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-bold text-slate-900">
                              {item.classroomName}
                            </p>
                            <p className="text-xs font-medium text-slate-500">
                              {classroomRoleLabel(item.role)}
                            </p>
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  {selectedAssignments.length > 0 ? (
                    <p className="mt-3 flex gap-2 text-xs font-medium leading-relaxed text-slate-500">
                      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                      {t("pages:staff.directory.reassignHint")}
                    </p>
                  ) : null}
                </section>
              </aside>

              <section className="space-y-5">
                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgb(15,23,42,0.04)]">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-slate-500">
                      <School className="h-4 w-4 text-indigo-500" />
                      {t("pages:staff.directory.classroom")}
                    </div>
                    <span className="text-[11px] font-bold text-slate-400">
                      {filteredAssignableClassrooms.length}
                    </span>
                  </div>

                  {assignableClassrooms.length === 0 ? (
                    <div className="mt-3 rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4 text-sm font-medium text-slate-500">
                      {t("pages:staff.directory.noOtherClassrooms")}
                    </div>
                  ) : (
                    <>
                      <div className="relative mt-3">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                        <input
                          type="search"
                          value={assignSearch}
                          onChange={(event) => setAssignSearch(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") event.preventDefault();
                          }}
                          placeholder={t("pages:classrooms.searchPlaceholder")}
                          className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-3 text-sm font-medium text-slate-800 outline-none transition focus:border-indigo-300 focus:bg-white focus:ring-2 focus:ring-indigo-500/30"
                        />
                      </div>

                      <div className="mt-3 max-h-[280px] space-y-2 overflow-y-auto overscroll-contain pr-1">
                        {filteredAssignableClassrooms.length === 0 ? (
                          <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4 text-sm font-medium text-slate-500">
                            {t("pages:staff.directory.noStaffSearch")}
                          </p>
                        ) : (
                          filteredAssignableClassrooms.map((room) => {
                            const selected = assignData.classroomId === room.id;
                            return (
                              <label
                                key={room.id}
                                className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition focus-within:ring-2 focus-within:ring-indigo-500/30 ${
                                  selected
                                    ? "border-indigo-500 bg-indigo-50/70 ring-1 ring-indigo-500/20"
                                    : "border-slate-200 bg-white hover:border-indigo-200 hover:bg-slate-50"
                                }`}
                              >
                                <input
                                  type="radio"
                                  name="assignClassroomId"
                                  value={room.id}
                                  checked={selected}
                                  onChange={() =>
                                    setAssignData({ ...assignData, classroomId: room.id })
                                  }
                                  className="sr-only"
                                />
                                <span
                                  className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${
                                    selected
                                      ? "bg-indigo-600 text-white"
                                      : "bg-slate-100 text-slate-500"
                                  }`}
                                >
                                  <School className="h-4 w-4" />
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-sm font-bold text-slate-900">
                                    {subjectRoomLabel(room.name, room.subject?.name)}
                                  </span>
                                  <span className="mt-0.5 block truncate text-xs font-medium text-slate-500">
                                    {room.gradeLevel?.name
                                      ? canonicalGradeName(room.gradeLevel.name)
                                      : t("pages:staff.directory.classroom")}
                                  </span>
                                </span>
                                <span
                                  className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border ${
                                    selected
                                      ? "border-indigo-600 bg-indigo-600 text-white"
                                      : "border-slate-300 bg-white text-transparent"
                                  }`}
                                >
                                  <Check className="h-3.5 w-3.5" />
                                </span>
                              </label>
                            );
                          })
                        )}
                      </div>
                    </>
                  )}
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgb(15,23,42,0.04)]">
                  <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-slate-500">
                    <Users className="h-4 w-4 text-indigo-500" />
                    {t("pages:staff.directory.roleInClass")}
                  </div>
                  <div className="mt-3 grid gap-2 sm:grid-cols-3">
                    {assignRoleOptions.map((option) => {
                      const active = assignData.role === option.value;
                      const Icon = option.icon;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setAssignData({ ...assignData, role: option.value })}
                          className={`flex min-h-[72px] flex-col items-start gap-2 rounded-xl border p-3 text-left transition ${
                            active
                              ? "border-indigo-500 bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/20"
                              : "border-slate-200 bg-white text-slate-600 hover:border-indigo-200 hover:bg-slate-50"
                          }`}
                        >
                          <span
                            className={`grid h-8 w-8 place-items-center rounded-lg ${
                              active ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-500"
                            }`}
                          >
                            <Icon className="h-4 w-4" />
                          </span>
                          <span className="text-sm font-bold">{option.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {selectedAssignClassroom ? (
                  <div className="rounded-2xl border border-emerald-100 bg-emerald-50/70 p-4">
                    <div className="flex items-start gap-3">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-600 text-white">
                        <Check className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-black uppercase tracking-wider text-emerald-700">
                          {t("pages:staff.directory.classroom")}
                        </p>
                        <p className="mt-1 truncate text-sm font-extrabold text-slate-900">
                          {classroomDisplayLabel(selectedAssignClassroom)}
                        </p>
                        <p className="text-xs font-semibold text-emerald-800">
                          {classroomRoleLabel(assignData.role)}
                        </p>
                      </div>
                    </div>
                  </div>
                ) : null}
              </section>
            </div>
          </form>
        ) : null}
      </DetailDrawerShell>

      <div className="bg-white rounded-[32px] shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] border border-slate-100 overflow-hidden">
        <div className="p-6 border-b border-slate-100">
          <ListFilterBar
            fields={filterFields}
            q={filters.q}
            onSearchChange={filters.setQ}
            values={filters.values}
            onValueChange={filters.setValue}
            onClear={filters.clear}
            searchPlaceholder={t("pages:staff.directory.searchPlaceholder")}
            shownCount={filteredStaff.length}
            totalCount={staffTotal}
            savedViewsScope={school?.id ? `${school.id}:staff` : undefined}
          />
        </div>

        <DataTable>
          <table className={dataTableClass.table}>
            <thead className={dataTableClass.thead}>
              <tr>
                <th className={`${dataTableClass.th} w-[26%]`}>
                  {t("pages:staff.directory.colStaff")}
                </th>
                <th className={`${dataTableClass.th} w-[12%]`}>
                  {t("common:role")}
                </th>
                <th className={`${dataTableClass.th} w-[16%]`}>
                  {t("pages:staff.directory.colContact")}
                </th>
                <th className={`${dataTableClass.th} w-[20%]`}>
                  {t("pages:staff.directory.colClass")}
                </th>
                <th className={`${dataTableClass.th} w-[10%]`}>
                  {t("pages:staff.directory.colStatus")}
                </th>
                {canManage || canImpersonate ? (
                  <th className={`${dataTableClass.thEnd} w-[16%]`}>
                    {t("pages:staff.directory.colActions")}
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody className={dataTableClass.tbody}>
              {loading ? (
                [1, 2, 3].map((i) => (
                  <tr key={i}>
                    <td colSpan={canManage || canImpersonate ? 6 : 5} className={`${dataTableClass.td} animate-pulse bg-slate-50/50 h-16`} />
                  </tr>
                ))
              ) : filteredStaff.length === 0 ? (
                <tr>
                  <td colSpan={canManage || canImpersonate ? 6 : 5} className={dataTableClass.tdEmpty}>
                    <div className="mx-auto max-w-sm rounded-2xl border border-dashed border-slate-200 p-8 space-y-2">
                      <p className="font-extrabold tracking-tight text-slate-900">{t("pages:staff.directory.noStaffTitle")}</p>
                      <p className="text-sm text-slate-500">
                        {filters.hasActiveFilters
                          ? t("pages:staff.directory.noStaffSearch")
                          : canManage
                            ? t("pages:staff.directory.noStaffEmptyManage")
                            : t("pages:staff.directory.noStaffEmptyView")}
                      </p>
                      {canManage && !filters.hasActiveFilters && (
                        <button
                          type="button"
                          onClick={() => setShowModal(true)}
                          className="mt-3 inline-flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-xl text-sm font-bold"
                        >
                          <UserPlus className="w-4 h-4" />
                          {t("pages:staff.add")}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                filteredStaff.map((staff) => {
                  const staffAssignments = assignmentsByStaff.get(staff.id) || [];
                  return (
                  <tr key={staff.id} className="hover:bg-slate-50/50 transition-colors">
                    <td className={dataTableClass.td}>
                      <div className="flex items-center gap-3 min-w-0">
                        <UserAvatar
                          userId={staff.id}
                          name={staff.name}
                          photoUrl={staff.photoUrl}
                          size="md"
                          rounded="2xl"
                        />
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 truncate">{staff.name}</p>
                          <p className="text-xs text-slate-500 truncate">{staff.email}</p>
                        </div>
                      </div>
                    </td>
                    <td className={dataTableClass.td}>
                      <span className="px-3 py-1 bg-slate-100 text-slate-600 rounded-lg text-xs font-black uppercase tracking-widest">
                        {resolveRoleLabel(staff.role, customRoles)}
                      </span>
                    </td>
                    <td className={`${dataTableClass.td} text-sm text-slate-600 font-medium`}>
                      <span className="truncate block">
                        {staff.phone || <span className="text-slate-400 italic">{t("pages:staff.directory.noPhone")}</span>}
                      </span>
                    </td>
                    <td className={dataTableClass.td}>
                      {staffAssignments.length === 0 ? (
                        <span className="text-xs text-slate-400 font-medium italic">
                          {t("pages:staff.directory.notAssigned")}
                        </span>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {staffAssignments.slice(0, 2).map((item) => (
                            <span
                              key={item.classroomId}
                              title={`${item.classroomName} • ${classroomRoleLabel(item.role)}`}
                              className="inline-flex max-w-full items-center px-2 py-1 rounded-lg bg-indigo-50 border border-indigo-100 text-[11px] font-bold text-indigo-700"
                            >
                              <span className="truncate">{item.classroomName}</span>
                            </span>
                          ))}
                          {staffAssignments.length > 2 ? (
                            <span
                              title={staffAssignments
                                .slice(2)
                                .map((item) => `${item.classroomName} • ${classroomRoleLabel(item.role)}`)
                                .join(", ")}
                              className="inline-flex items-center px-2 py-1 rounded-lg bg-slate-100 text-[11px] font-bold text-slate-600"
                            >
                              +{staffAssignments.length - 2}
                            </span>
                          ) : null}
                        </div>
                      )}
                    </td>
                    <td className={dataTableClass.td}>
                      <span
                        className={`px-3 py-1 rounded-lg text-xs font-black uppercase tracking-widest ${
                          staff.isActive !== false
                            ? "bg-emerald-50 text-emerald-600"
                            : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        {staff.isActive !== false ? t("common:active") : t("common:inactive")}
                      </span>
                    </td>
                    {(canManage || canImpersonate) && (
                      <td className={dataTableClass.td}>
                        <div className="flex items-center justify-end gap-1">
                          {canImpersonate &&
                            staff.role === "TEACHER" &&
                            staff.isActive !== false &&
                            staff.id !== user?.id && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="compact"
                                onClick={() => setImpersonateTarget(staff)}
                                title="Sign in as this teacher"
                                className="hover:bg-indigo-50 hover:text-indigo-700"
                              >
                                <LogIn className="w-4 h-4" />
                              </Button>
                            )}
                          {canManage && staff.role === "TEACHER" && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="compact"
                              onClick={() => openAssignDrawer(staff)}
                              title={
                                staffAssignments.length > 0
                                  ? t("pages:staff.directory.reassignClass")
                                  : t("pages:staff.directory.assignToClass")
                              }
                            >
                              <Plus className="w-4 h-4" />
                            </Button>
                          )}
                          {canManage && (
                            <>
                              <Button
                                type="button"
                                variant="ghost"
                                size="compact"
                                onClick={() => handleOpenEdit(staff)}
                                title={t("pages:staff.directory.editTitle")}
                              >
                                <Edit className="w-4 h-4" />
                              </Button>
                              {canRevealTemporaryPassword && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="compact"
                                  onClick={() => {
                                    setTemporaryPasswordTarget(staff);
                                    setShowTemporaryPasswordModal(true);
                                  }}
                                  title="View temporary password"
                                  className="hover:bg-amber-50 hover:text-amber-600"
                                >
                                  <KeyRound className="w-4 h-4" />
                                </Button>
                              )}
                              <Button
                                type="button"
                                variant="ghost"
                                size="compact"
                                onClick={() => setShowViewDetailsDrawer(true)}
                                title="View details"
                                className="hover:bg-slate-50 hover:text-slate-800"
                              >
                                <Info className="w-4 h-4" />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="compact"
                                onClick={() => handleDeleteStaff(staff.id)}
                                title={t("pages:staff.confirm.deleteTitle")}
                                className="hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 className="w-4 h-4" />
                              </Button>
                            </>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </DataTable>
        <ListPagination
          total={staffTotal}
          page={filters.page}
          pageSize={filters.pageSize}
          onPageChange={filters.setPage}
          onPageSizeChange={filters.setPageSize}
        />
      </div>

      <DetailDrawerShell
        open={showEditModal}
        onClose={() => setShowEditModal(false)}
        eyebrow={t("pages:staff.titleDirectory")}
        title={t("pages:staff.directory.editTitle")}
        subtitle={t("pages:staff.directory.editSubtitle")}
        badge={
          <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-bold text-slate-200">
            {resolveRoleLabel(editFormData.role, customRoles)}
          </span>
        }
        footer={
          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={() => setShowEditModal(false)}
              className="px-5 py-2.5 text-sm font-bold text-slate-600 border border-slate-200 rounded-xl hover:bg-slate-50 transition-colors"
            >
              {t("common:cancel")}
            </button>
            <button
              type="submit"
              form="edit-staff-form"
              disabled={submitting}
              className="px-5 py-2.5 text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl transition-colors disabled:opacity-50"
            >
              {submitting ? t("common:saving") : t("common:saveChanges")}
            </button>
          </div>
        }
      >
        <form id="edit-staff-form" onSubmit={handleSaveEdit} className="space-y-6">
              <StaffPhotoField
                name={editFormData.name}
                photoUrl={editFormData.photoUrl || null}
                onChange={(photoUrl) =>
                  setEditFormData({ ...editFormData, photoUrl: photoUrl || "" })
                }
                onError={(message) => showToast(message, "error")}
                disabled={submitting}
              />
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">{t("common:fullName")}</label>
                <input
                  type="text"
                  value={editFormData.name}
                  onChange={(e) => setEditFormData({ ...editFormData, name: e.target.value })}
                  className={fieldClass}
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">{t("common:email")}</label>
                <input
                  type="email"
                  value={editFormData.email}
                  onChange={(e) => setEditFormData({ ...editFormData, email: e.target.value })}
                  className={fieldClass}
                  required
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">{t("common:role")}</label>
                  <select
                    value={editFormData.role}
                    onChange={(e) => setEditFormData({ ...editFormData, role: e.target.value })}
                    className={fieldClass}
                    disabled={!canChangeRoles}
                  >
                    {STAFF_CREATE_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {staffRoleLabel(r)}
                      </option>
                    ))}
                    {customRoles.length > 0 ? (
                      <optgroup label="Custom roles">
                        {customRoles.map((r) => (
                          <option key={r.id} value={`${CUSTOM_ROLE_VALUE_PREFIX}${r.id}`}>
                            {r.name}
                            {r.isActive ? "" : " (inactive)"}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                  </select>
                  {!canChangeRoles ? (
                    <p className="text-xs text-slate-500 mt-1">
                      {t("pages:staff.directory.roleChangeHint")}
                    </p>
                  ) : null}
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">{t("common:phone")}</label>
                  <input
                    type="text"
                    value={editFormData.phone}
                    onChange={(e) => setEditFormData({ ...editFormData, phone: e.target.value })}
                    className={fieldClass}
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">{t("common:dateOfBirth")}</label>
                  <input
                    type="date"
                    value={editFormData.dob}
                    onChange={(e) => setEditFormData({ ...editFormData, dob: e.target.value })}
                    className={fieldClass}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">{t("common:gender")}</label>
                  <select
                    value={editFormData.gender}
                    onChange={(e) => setEditFormData({ ...editFormData, gender: e.target.value })}
                    className={fieldClass}
                  >
                    <option value="">{t("pages:staff.preferNotToSay")}</option>
                    <option value="MALE">{t("common:male")}</option>
                    <option value="FEMALE">{t("common:female")}</option>
                    <option value="OTHER">{t("common:other")}</option>
                  </select>
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">{t("common:address")}</label>
                <textarea
                  value={editFormData.address}
                  onChange={(e) => setEditFormData({ ...editFormData, address: e.target.value })}
                  className={`${fieldClass} min-h-[72px]`}
                  rows={2}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">{t("pages:staff.directory.joined")}</label>
                  <input
                    type="date"
                    value={editFormData.joiningDate}
                    onChange={(e) => setEditFormData({ ...editFormData, joiningDate: e.target.value })}
                    className={fieldClass}
                  />
                </div>
                <div className="flex items-end">
                  <label className="flex items-center gap-3 w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editFormData.isActive}
                      onChange={(e) => setEditFormData({ ...editFormData, isActive: e.target.checked })}
                      className="w-4 h-4 rounded border-slate-300 text-indigo-600"
                    />
                    <span className="text-sm font-semibold text-slate-800">{t("common:active")}</span>
                  </label>
                </div>
              </div>

              {showPasswordReset ? (
                <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 space-y-3">
                  <div>
                    <p className="text-sm font-extrabold tracking-tight text-slate-900">
                      {t("pages:staff.resetPassword")}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 leading-relaxed">
                      {t("pages:staff.resetPasswordHint")}
                    </p>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                      {t("pages:staff.newPassword")}
                    </label>
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={editFormData.newPassword}
                      onChange={(e) => setEditFormData({ ...editFormData, newPassword: e.target.value })}
                      className={fieldClass}
                      placeholder="••••••••"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                      {t("pages:staff.confirmPassword")}
                    </label>
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={editFormData.confirmPassword}
                      onChange={(e) =>
                        setEditFormData({ ...editFormData, confirmPassword: e.target.value })
                      }
                      className={fieldClass}
                      placeholder="••••••••"
                    />
                  </div>
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editFormData.mustChangePassword}
                      onChange={(e) =>
                        setEditFormData({ ...editFormData, mustChangePassword: e.target.checked })
                      }
                      className="w-4 h-4 rounded border-slate-300 text-indigo-600"
                    />
                    <span className="text-sm font-semibold text-slate-800">
                      {t("pages:staff.requirePasswordChange")}
                    </span>
                  </label>
                </div>
              ) : canResetPasswords && editFormData.role === "SCHOOL_ADMIN" ? (
                <p className="rounded-2xl border border-amber-100 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800 leading-relaxed">
                  {t("pages:staff.schoolAdminPasswordLocked")}
                </p>
              ) : null}

        </form>
      </DetailDrawerShell>

      <TemporaryPasswordRevealModal
        open={showTemporaryPasswordModal}
        target={temporaryPasswordTarget}
        onClose={() => setShowTemporaryPasswordModal(false)}
      />
      <DetailDrawerShell
        open={showViewDetailsDrawer}
        onClose={() => setShowViewDetailsDrawer(false)}
        eyebrow={t("pages:staff.directory.colStaff")}
        title={selectedViewStaff ? `Staff Details: ${selectedViewStaff.name}` : t("pages:staff.directory.viewDetails")}
        subtitle={selectedViewStaff ? `${selectedViewStaff.email || ""}` : t("pages:staff.directory.selectStaffToView")}
        badge={
          selectedViewStaff ? (
            <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-bold text-slate-200">
              {resolveRoleLabel(selectedViewStaff.role, customRoles)}
            </span>
          ) : undefined
        }
        footer={
          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={() => setShowViewDetailsDrawer(false)}
              className="px-5 py-2.5 text-sm font-bold text-slate-600 border border-slate-200 rounded-xl hover:bg-slate-50 transition-colors"
            >
              {t("common:cancel")}
            </button>
            {selectedViewStaff ? (
              <button
                type="button"
                onClick={() => setShowViewDetailsDrawer(false)}
                className="px-5 py-2.5 text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl transition-colors"
              >
                {t("common:close")}
              </button>
            ) : null}
          </div>
        }
      >
        {selectedViewStaff ? (
          <div className="p-5 sm:p-7">
            <div className="space-y-4">
              <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-slate-500">
                    <Users className="h-4 w-4 text-indigo-500" />
                    {t("pages:staff.directory.roleInClass")}
                  </div>
                  <span className={`px-3 py-1 rounded-lg text-xs font-black uppercase tracking-widest ${selectedViewStaff.isActive !== false ? "bg-emerald-50 text-emerald-600" : "bg-slate-100 text-slate-500"}`}>
                    {selectedViewStaff.isActive !== false ? t("common:active") : t("common:inactive")}
                  </span>
                </div>
                <div className="mt-3 space-y-2">
                  <div className="rounded-xl border border-dashed border-slate-200 bg-white p-4 text-sm font-medium text-slate-500">
                    <p className="font-bold text-slate-900">{t("pages:staff.directory.defaultPassword")}</p>
                    <p className="mt-1 text-slate-500 break-all">{selectedViewStaff.defaultPassword || t("pages:staff.directory.noDefaultPassword")}</p>
                  </div>
                  <div className="rounded-xl border border-dashed border-slate-200 bg-white p-4 text-sm font-medium text-slate-500">
                    <p className="font-bold text-slate-900">{t("pages:staff.directory.joined")}</p>
                    <p className="mt-1 text-slate-500">{selectedViewStaff.joiningDate || t("pages:staff.directory.noJoiningDate")}</p>
                  </div>
                  <div className="rounded-xl border border-dashed border-slate-200 bg-white p-4 text-sm font-medium text-slate-500">
                    <p className="font-bold text-slate-900">{t("pages:staff.directory.role")}</p>
                    <p className="mt-1 text-slate-500">{resolveRoleLabel(selectedViewStaff.role, customRoles)}</p>
                  </div>
                </div>
              </div>
              {canResetPasswords && (
                <div className="mt-4 rounded-2xl border border-indigo-200 bg-indigo-50 p-4 space-y-3">
                  <p className="text-sm font-extrabold tracking-tight text-slate-900">
                    {t("pages:staff.resetPassword")}
                  </p>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    {t("pages:staff.resetPasswordHint")}
                  </p>
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                      {t("pages:staff.newPassword")}
                    </label>
                    <input
                      type="password"
                      autoComplete="new-password"
                      value=""
                      onChange={(e) => {}}
                      className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none font-mono text-sm placeholder-••••••••"
                      defaultValue=""
                    />
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                        {t("pages:staff.confirmPassword")}
                      </label>
                      <input
                        type="password"
                        autoComplete="new-password"
                        value=""
                        onChange={(e) => {}}
                        className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none font-mono text-sm placeholder-••••••••"
                        defaultValue=""
                      />
                      <label className="flex items-center gap-3 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={true}
                          onChange={() => {}}
                          className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                        />
                        <span className="text-sm font-semibold text-slate-800">
                          {t("pages:staff.requirePasswordChange")}
                        </span>
                      </label>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="p-5 sm:p-7 text-center">
            <p className="text-slate-500">{t("pages:staff.directory.selectStaffToView")}</p>
            <div className="mt-4">
              {filteredStaff.map((staff) => (
                <Button
                  key={staff.id}
                  type="button"
                  variant="secondary"
                  size="icon"
                  onClick={() => setSelectedViewStaff(staff)}
                  className="hover:bg-slate-50 hover:text-slate-800"
                >
                  <Info className="w-4 h-4" />
                </Button>
              ))}
            </div>
          </div>
        )}
      </DetailDrawerShell>
      </div>
  );
};

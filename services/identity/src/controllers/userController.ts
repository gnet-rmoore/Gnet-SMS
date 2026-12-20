import { userService } from "../services/userService";
import { bulkImportService } from "../services/bulkImportService";
import { fetchStudentGrades } from "../lib/academicClient";
import { temporaryPasswordService } from "../services/temporaryPasswordService";
import { logSystemEvent } from "../utils/logger";

function sanitizeImportFileName(raw: unknown): string {
  const base = String(raw || "unknown").split(/[\\/]/).pop() || "unknown";
  return base.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 255) || "unknown";
}

/** Ported from src/server/controllers/userController.ts */
export const userController = {
  async getStudents(req: any, res: any) {
    const { schoolId } = req.params;
    try {
      if (req.user?.schoolId !== schoolId && req.user?.role !== "SUPER_ADMIN") {
        return res.status(403).json({ error: "Unauthorized" });
      }
      const hasPaging = req.query.page != null || req.query.pageSize != null;
      const result = await userService.getStudents(schoolId, {
        gradeLevelId: req.query.gradeLevelId ? String(req.query.gradeLevelId) : undefined,
        feeCohort: req.query.feeCohort ? String(req.query.feeCohort) : undefined,
        stream: req.query.stream ? String(req.query.stream) : undefined,
        q: req.query.q ? String(req.query.q) : undefined,
        page: req.query.page as string | undefined,
        pageSize: req.query.pageSize as string | undefined,
        unpaged: !hasPaging,
      });
      res.json(hasPaging ? result : result.items);
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to fetch students" });
    }
  },

  async getStudentsInternal(req: any, res: any) {
    const { schoolId } = req.params;
    try {
      const hasPaging = req.query.page != null || req.query.pageSize != null;
      const result = await userService.getStudents(schoolId, {
        gradeLevelId: req.query.gradeLevelId ? String(req.query.gradeLevelId) : undefined,
        feeCohort: req.query.feeCohort ? String(req.query.feeCohort) : undefined,
        stream: req.query.stream ? String(req.query.stream) : undefined,
        q: req.query.q ? String(req.query.q) : undefined,
        page: req.query.page as string | undefined,
        pageSize: req.query.pageSize as string | undefined,
        unpaged: hasPaging ? undefined : true,
      });
      if (hasPaging) {
        return res.json(result);
      }
      res.json(result.items);
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to fetch students" });
    }
  },

  async createStudent(req: any, res: any) {
    const { schoolId } = req.params;
    try {
      if (req.user.schoolId !== schoolId && req.user.role !== "SUPER_ADMIN") {
        return res.status(403).json({ error: "Unauthorized" });
      }
      const student = await userService.createStudent(schoolId, req.body);
      await logSystemEvent(
        "user_created",
        "USERS",
        `Student created: ${student.email || student.id}`,
        "INFO",
        req,
        {
          category: "USER_MGMT",
          entityType: "User",
          entityId: student.id,
          schoolId,
          outcome: "SUCCESS",
          targetUserId: student.id,
          targetUserEmail: student.email,
          targetUserName: student.name,
          targetUserRole: "STUDENT",
          dataSensitivity: "PII",
          after: { id: student.id, email: student.email, role: "STUDENT", name: student.name },
          tags: ["user", "student", "create"],
        }
      );
      res.json(student);
    } catch (err: any) {
      res.status(Number(err?.status) || 400).json({ error: err.message || "Failed to enroll student" });
    }
  },

  async getStaff(req: any, res: any) {
    const { schoolId } = req.params;
    try {
      if (req.user.schoolId !== schoolId && req.user.role !== "SUPER_ADMIN") {
        return res.status(403).json({ error: "Unauthorized" });
      }
      const hasPaging = req.query.page != null || req.query.pageSize != null;
      const result = await userService.getStaff(schoolId, {
        q: req.query.q ? String(req.query.q) : undefined,
        role: req.query.role ? String(req.query.role) : undefined,
        isActive:
          req.query.isActive !== undefined ? String(req.query.isActive) : undefined,
        page: req.query.page as string | undefined,
        pageSize: req.query.pageSize as string | undefined,
        unpaged: !hasPaging,
      });
      res.json(hasPaging ? result : result.items);
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to fetch staff" });
    }
  },

  async getUsersByRolesInternal(req: any, res: any) {
    const { schoolId } = req.params;
    try {
      const rolesRaw = String(req.query.roles || "");
      const roles = rolesRaw
        .split(",")
        .map((r: string) => r.trim())
        .filter(Boolean);
      const hasPaging = req.query.limit !== undefined || req.query.offset !== undefined;
      let paging: { limit: number; offset: number } | undefined;
      if (hasPaging) {
        const limit = req.query.limit === undefined ? 500 : Number(req.query.limit);
        const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);
        if (
          !Number.isSafeInteger(limit) ||
          limit < 1 ||
          limit > 500 ||
          !Number.isSafeInteger(offset) ||
          offset < 0
        ) {
          return res.status(400).json({ error: "Invalid user pagination" });
        }
        paging = { limit, offset };
      }
      const users = await userService.getUsersByRoles(schoolId, roles, paging);
      res.json(users);
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to fetch users" });
    }
  },

  /** Internal - capped, school-scoped user search for name filters (D6/F12). */
  async searchUsersInternal(req: any, res: any) {
    const { schoolId } = req.params;
    try {
      const q = String(req.query.q || "").trim();
      if (!q) return res.status(400).json({ error: "q is required" });
      const limit = req.query.limit === undefined ? 200 : Number(req.query.limit);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) {
        return res.status(400).json({ error: "Invalid limit" });
      }
      res.json(await userService.searchUsers(schoolId, q, limit));
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to search users" });
    }
  },

  async getParentsForSchoolInternal(req: any, res: any) {
    const { schoolId } = req.params;
    try {
      let paging: { limit: number; offset: number } | undefined;
      if (req.query.limit != null || req.query.offset != null) {
        const limit = Number(req.query.limit);
        const offset = Number(req.query.offset);
        if (
          !Number.isSafeInteger(limit) ||
          limit < 1 ||
          limit > 500 ||
          !Number.isSafeInteger(offset) ||
          offset < 0
        ) {
          return res.status(400).json({ error: "Invalid parent pagination" });
        }
        paging = { limit, offset };
      }
      const parents = await userService.getParentsForSchool(schoolId, paging);
      res.json(parents);
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to fetch parents" });
    }
  },

  async getParentForSchoolInternal(req: any, res: any) {
    try {
      const parent = await userService.getParentForSchool(
        req.params.schoolId,
        req.params.parentId
      );
      if (!parent) return res.status(404).json({ error: "Parent not found in this school" });
      res.json(parent);
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to fetch parent" });
    }
  },

  async lookupUserByEmailInternal(req: any, res: any) {
    const { schoolId } = req.params;
    try {
      const email = String(req.query.email || "");
      const user = await userService.lookupByEmailInSchool(schoolId, email);
      if (!user) return res.status(404).json({ error: "Not found" });
      res.json(user);
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Lookup failed" });
    }
  },

  async createStaff(req: any, res: any) {
    const { schoolId } = req.params;
    try {
      if (req.user.schoolId !== schoolId && req.user.role !== "SUPER_ADMIN") {
        return res.status(403).json({ error: "Unauthorized" });
      }
      const staff = await userService.createStaff(schoolId, req.body);
      await logSystemEvent(
        "user_created",
        "USERS",
        `Staff created: ${staff.email || staff.id} (${staff.role})`,
        "INFO",
        req,
        {
          category: "USER_MGMT",
          entityType: "User",
          entityId: staff.id,
          schoolId,
          outcome: "SUCCESS",
          targetUserId: staff.id,
          targetUserEmail: staff.email,
          targetUserName: staff.name,
          targetUserRole: staff.role,
          dataSensitivity: "PII",
          after: { id: staff.id, email: staff.email, role: staff.role, name: staff.name },
          tags: ["user", "staff", "create"],
        }
      );
      res.json(staff);
    } catch (err: any) {
      res.status(Number(err?.status) || 400).json({ error: err.message || "Failed to create staff" });
    }
  },

  /** Proxies to Academic — GradeEntry is owned there now. */
  async getStudentGrades(req: any, res: any) {
    const { studentId } = req.params;
    try {
      if (req.user.role === "STUDENT" && req.user.id !== studentId) {
        return res.status(403).json({ error: "Unauthorized" });
      }
      const grades = await fetchStudentGrades(studentId, req.headers.authorization);
      res.json(grades);
    } catch (err: any) {
      res.status(502).json({ error: err.message || "Failed to fetch student grades" });
    }
  },

  async getParentsChildren(req: any, res: any) {
    const { parentId } = req.params;
    try {
      if (req.user.id !== parentId && !["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(req.user.role)) {
        return res.status(403).json({ error: "Unauthorized" });
      }
      const linkedStudents = await userService.getParentsChildren(parentId);
      res.json(linkedStudents);
    } catch (err: any) {
      console.error("Failed to fetch parent's children:", err);
      res.status(500).json({ error: err.message || "Failed to fetch children" });
    }
  },

  async getUserById(req: any, res: any) {
    const { userId } = req.params;
    try {
      const user = await userService.getUserById(userId);
      if (!user) return res.status(404).json({ error: "User not found" });
      res.json(user);
    } catch (err: any) {
      res.status(500).json({ error: "Failed to fetch user" });
    }
  },

  async getMyGuide(req: any, res: any) {
    try {
      const result = await userService.getGuideProgress(req.user.id);
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to load guide" });
    }
  },

  async patchMyGuide(req: any, res: any) {
    try {
      const result = await userService.updateGuideProgress(req.user.id, req.body || {});
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 400).json({ error: err.message || "Failed to update guide" });
    }
  },

  async getSchoolGuideStats(req: any, res: any) {
    try {
      const schoolId = String(req.params.schoolId || "");
      if (req.user?.role !== "SUPER_ADMIN" && req.user?.schoolId !== schoolId) {
        return res.status(403).json({ error: "Unauthorized" });
      }
      const result = await userService.getSchoolGuideStats(schoolId);
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to load guide stats" });
    }
  },

  async updateUser(req: any, res: any) {
    const { userId } = req.params;
    try {
      const actor = req.user
        ? { id: req.user.id, role: req.user.role, schoolId: req.user.schoolId ?? null }
        : undefined;
      const before = await userService.getUserById(userId);
      const user = await userService.updateUser(userId, req.body, actor);
      const bodyKeys = Object.keys(req.body || {}).filter((k) => req.body[k] !== undefined);
      const action = bodyKeys.includes("password")
        ? "password_change"
        : bodyKeys.includes("photoUrl")
          ? "profile_picture_updated"
          : bodyKeys.includes("isActive")
            ? req.body.isActive
              ? "user_activated"
              : "user_deactivated"
            : "user_updated";
      const isPasswordChange = bodyKeys.includes("password");
      await logSystemEvent(
        action,
        "USERS",
        `User ${action.replace(/_/g, " ")}: ${user.email || userId}`,
        isPasswordChange ? "WARNING" : "INFO",
        req,
        {
          category: isPasswordChange ? "AUTH" : "USER_MGMT",
          entityType: "User",
          entityId: userId,
          schoolId: user.schoolId ?? before?.schoolId ?? null,
          outcome: "SUCCESS",
          targetUserId: userId,
          targetUserEmail: user.email ?? before?.email,
          targetUserName: user.name ?? before?.name,
          targetUserRole: user.role ?? before?.role,
          dataSensitivity: isPasswordChange ? "SECRET" : "PII",
          before: before
            ? {
                name: before.name,
                email: before.email,
                role: before.role,
                phone: before.phone,
                isActive: before.isActive,
                photoUrl: before.photoUrl,
                ...(before.stream !== undefined ? { stream: before.stream } : {}),
              }
            : null,
          after: {
            name: user.name,
            email: user.email,
            role: user.role,
            phone: user.phone,
            ...(user.stream !== undefined ? { stream: user.stream } : {}),
            isActive: user.isActive,
            photoUrl: user.photoUrl,
            changedFields: bodyKeys.filter((k) => k !== "password" && k !== "currentPassword"),
          },
          tags: ["user", "update", action],
        }
      );
      res.json(user);
    } catch (err: any) {
      res.status(err.status || 400).json({
        error: err.message || "Failed to update user",
        ...(err.code ? { code: err.code } : {}),
        ...(err.gradeEntryCount !== undefined
          ? { gradeEntryCount: err.gradeEntryCount }
          : {}),
      });
    }
  },

  async bulkAssignStudentStream(req: any, res: any) {
    const { schoolId } = req.params;
    try {
      if (req.user?.schoolId !== schoolId && req.user?.role !== "SUPER_ADMIN") {
        return res.status(403).json({ error: "Unauthorized" });
      }
      const studentIds = Array.isArray(req.body?.studentIds) ? req.body.studentIds : [];
      const result = await userService.bulkAssignStudentStream(
        schoolId,
        studentIds,
        req.body?.stream
      );
      await logSystemEvent(
        "student_streams_assigned",
        "USERS",
        `Assigned ${result.updated} student(s) to ${result.stream || "no stream"}`,
        "INFO",
        req,
        {
          category: "USER_MGMT",
          entityType: "STREAM_ASSIGNMENT",
          entityId: schoolId,
          schoolId,
          after: { stream: result.stream, updated: result.updated },
          tags: ["streams", "students"],
        }
      );
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 400).json({
        error: err.message || "Failed to assign stream",
        ...(err.code ? { code: err.code } : {}),
      });
    }
  },

  async getStreamSummary(req: any, res: any) {
    const { schoolId } = req.params;
    try {
      if (req.user?.schoolId !== schoolId && req.user?.role !== "SUPER_ADMIN") {
        return res.status(403).json({ error: "Unauthorized" });
      }
      res.json(await userService.getStreamSummary(schoolId));
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to load stream summary" });
    }
  },

  async revealTemporaryPassword(req: any, res: any) {
    const { userId } = req.params;
    const isSuperAdmin = req.user?.role === "SUPER_ADMIN";
    const schoolId = isSuperAdmin ? null : String(req.user?.schoolId || "");
    try {
      if (!isSuperAdmin && !schoolId) {
        return res.status(403).json({ error: "School context is required" });
      }
      const result = await temporaryPasswordService.revealTemporaryPassword(userId, schoolId);
      let auditFailed = false;
      try {
        await logSystemEvent(
          "user_temporary_password_revealed",
          "AUTH",
          `Temporary password reveal for user ${userId}: ${result ? "SUCCESS" : "NOT_FOUND"}`,
          "WARNING",
          req,
          {
            category: "SECURITY",
            entityType: "User",
            entityId: userId,
            schoolId: result?.schoolId || schoolId,
            outcome: result ? "SUCCESS" : "NOT_FOUND",
            targetUserId: userId,
            targetUserEmail: result?.email || null,
            targetUserName: result?.name || null,
            targetUserRole: result?.role || null,
            dataSensitivity: "SECRET",
            tags: ["user", "temporary-password", "reveal"],
          }
        );
      } catch (logErr: any) {
        auditFailed = true;
        console.error("Failed to audit temporary password reveal", logErr?.message || logErr);
      }
      if (!result) {
        return res.status(404).json({ error: "No active temporary password found" });
      }
      if (auditFailed) {
        return res.status(500).json({ error: "Failed to audit temporary password reveal" });
      }
      res.json(result);
    } catch (err: any) {
      try {
        await logSystemEvent(
          "user_temporary_password_reveal_failed",
          "AUTH",
          `Temporary password reveal failed for user ${userId}: ${err?.message || "unknown error"}`,
          "WARNING",
          req,
          {
            category: "SECURITY",
            entityType: "User",
            entityId: userId,
            schoolId: req.resourceSchoolId || req.user?.schoolId || null,
            outcome: "FAILURE",
            targetUserId: userId,
            dataSensitivity: "SECRET",
            tags: ["user", "temporary-password", "reveal", "failure"],
          }
        );
      } catch (logErr: any) {
        console.error("Failed to audit temporary password reveal failure", logErr?.message || logErr);
      }
      res.status(err.status || 500).json({ error: err.message || "Failed to reveal temporary password" });
    }
  },

  async listSchoolUsers(req: any, res: any) {
    const { schoolId } = req.params;
    try {
      if (req.user.schoolId !== schoolId && req.user.role !== "SUPER_ADMIN") {
        return res.status(403).json({ error: "Unauthorized" });
      }
      const result = await userService.listSchoolUsers(schoolId, {
        q: req.query.q ? String(req.query.q) : undefined,
        role: req.query.role ? String(req.query.role) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
        offset: req.query.offset ? Number(req.query.offset) : undefined,
      });
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to list users" });
    }
  },

  async changeUserRole(req: any, res: any) {
    const { userId } = req.params;
    try {
      const nextRole = req.body?.role;
      if (!nextRole || typeof nextRole !== "string") {
        return res.status(400).json({ error: "role is required" });
      }
      const actor = {
        id: req.user.id,
        role: req.user.role,
        schoolId: req.user.schoolId ?? null,
      };
      const before = await userService.getUserById(userId);
      const updated = await userService.changeUserRole(userId, nextRole, actor);
      await logSystemEvent(
        "role_assigned",
        "ROLES",
        `Role changed for ${updated.email || userId}: ${before?.role || "?"} → ${nextRole}`,
        "WARNING",
        req,
        {
          category: "ROLE",
          entityType: "User",
          entityId: userId,
          schoolId: updated.schoolId ?? before?.schoolId ?? null,
          outcome: "SUCCESS",
          targetUserId: userId,
          targetUserEmail: updated.email ?? before?.email,
          targetUserName: updated.name ?? before?.name,
          targetUserRole: nextRole,
          changesSummary: `role: ${before?.role || "?"} → ${nextRole}`,
          dataSensitivity: "PII",
          before: { role: before?.role },
          after: { role: nextRole },
          tags: ["role", "assign"],
        }
      );
      res.json(updated);
    } catch (err: any) {
      res.status(err.status || 400).json({ error: err.message || "Failed to change role" });
    }
  },

  async listRoleChangeAudit(req: any, res: any) {
    const { schoolId } = req.params;
    try {
      if (req.user.schoolId !== schoolId && req.user.role !== "SUPER_ADMIN") {
        return res.status(403).json({ error: "Unauthorized" });
      }
      const rows = await userService.listRoleChangeAudit(
        schoolId,
        req.query.limit ? Number(req.query.limit) : 50
      );
      res.json(rows);
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to load role audit" });
    }
  },

  async deleteUser(req: any, res: any) {
    const { userId } = req.params;
    try {
      const before = await userService.getUserById(userId);
      await userService.deleteUser(userId);
      await logSystemEvent(
        "user_deleted",
        "USERS",
        `User deleted: ${before?.email || userId}`,
        "WARNING",
        req,
        {
          category: "USER_MGMT",
          entityType: "User",
          entityId: userId,
          schoolId: before?.schoolId ?? null,
          outcome: "SUCCESS",
          targetUserId: userId,
          targetUserEmail: before?.email,
          targetUserName: before?.name,
          targetUserRole: before?.role,
          changesSummary: `deleted user ${before?.email || "unknown"}`,
          dataSensitivity: "PII",
          before: before
            ? { name: before.name, email: before.email, role: before.role, isActive: before.isActive }
            : null,
          tags: ["user", "delete"],
        }
      );
      res.json({ success: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message || "Failed to delete user" });
    }
  },

  // --- Internal (service-to-service) ---
  async findOrCreateUserInternal(req: any, res: any) {
    try {
      const user = await userService.findOrCreateUser(req.body);
      const { passwordHash: _passwordHash, emailVerificationTokenHash: _emailToken, passwordResetTokenHash: _resetToken, ...safeUser } =
        user as Record<string, unknown>;
      res.json(safeUser);
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to find or create user" });
    }
  },

  /**
   * Temporary-password pickup for a service that just created the account
   * (lifecycle enrollment retries, A-07).
   *
   * The stored value is deliberately NOT cleared here: a reveal that happens
   * before a later enrollment step fails would otherwise lose the only copy of
   * a password that was never delivered. It still expires with the normal TTL
   * and is cleared when the user changes it; the user-facing reveal stays
   * available to staff.
   */
  async revealTemporaryPasswordInternal(req: any, res: any) {
    const userId = String(req.params.id);
    const schoolId = req.body?.schoolId ? String(req.body.schoolId) : null;
    try {
      const result = await temporaryPasswordService.revealTemporaryPassword(userId, schoolId);
      let auditFailed = false;
      try {
        await logSystemEvent(
          "user_temporary_password_revealed_internal",
          "AUTH",
          `Internal temporary password reveal for user ${userId}: ${result ? "SUCCESS" : "NOT_FOUND"}`,
          "WARNING",
          req,
          {
            category: "SECURITY",
            entityType: "User",
            entityId: userId,
            schoolId: result?.schoolId || schoolId,
            outcome: result ? "SUCCESS" : "NOT_FOUND",
            targetUserId: userId,
            targetUserEmail: result?.email || null,
            dataSensitivity: "SECRET",
            tags: ["user", "temporary-password", "internal"],
          }
        );
      } catch (logErr: any) {
        auditFailed = true;
        console.error("Failed to audit internal temporary password reveal", logErr?.message || logErr);
      }
      if (!result) {
        return res.status(404).json({ error: "No temporary password available" });
      }
      if (auditFailed) {
        return res.status(500).json({ error: "Failed to audit temporary password reveal" });
      }
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to reveal temporary password",
      });
    }
  },

  async getUserByIdInternal(req: any, res: any) {
    try {
      const user = await userService.getUserById(req.params.id);
      if (!user) return res.status(404).json({ error: "User not found" });
      res.json(user);
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to fetch user" });
    }
  },

  async getUsersByIdsInternal(req: any, res: any) {
    try {
      const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
      const users = await userService.getUsersByIds(ids);
      res.json({ users });
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to fetch users" });
    }
  },

  /** Placement-only patch for Year Transition commit (Academic → Identity). */
  async patchUserInternal(req: any, res: any) {
    try {
      const { gradeLevelId, feeCohort } = req.body || {};
      const patch: Record<string, unknown> = {};
      if (gradeLevelId !== undefined) patch.gradeLevelId = gradeLevelId;
      if (feeCohort !== undefined) patch.feeCohort = feeCohort;
      if (Object.keys(patch).length === 0) {
        return res.status(400).json({ error: "No placement fields to update" });
      }
      const user = await userService.updateUser(req.params.id, patch);
      res.json(user);
    } catch (err: any) {
      res.status(err.status || 400).json({ error: err.message || "Failed to patch user" });
    }
  },

  async createParentLinkInternal(req: any, res: any) {
    try {
      const { parentId, studentId } = req.body;
      const link = await userService.createParentLink(parentId, studentId);
      res.json(link);
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to link parent/student" });
    }
  },

  async getParentsChildrenInternal(req: any, res: any) {
    try {
      const linkedStudents = await userService.getParentsChildren(req.params.parentId);
      res.json(linkedStudents);
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to fetch children" });
    }
  },

  async getStudentParentsInternal(req: any, res: any) {
    try {
      const parentIds = await userService.getStudentParentIds(req.params.studentId);
      res.json(parentIds);
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to fetch student parents" });
    }
  },

  async assertParentLinkedInternal(req: any, res: any) {
    try {
      await userService.assertParentLinked(req.params.parentId, req.params.studentId);
      res.status(204).end();
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to verify parent link" });
    }
  },

  async verifyReturningStudentInternal(req: any, res: any) {
    try {
      const schoolId = String(req.params.schoolId || req.body?.schoolId || "");
      const idNumber = req.body?.idNumber != null ? String(req.body.idNumber) : null;
      const email = req.body?.email != null ? String(req.body.email) : null;
      const dob = req.body?.dob != null ? String(req.body.dob) : null;
      const student = await userService.verifyReturningStudent(
        schoolId,
        { idNumber, email },
        dob
      );
      res.json(student);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message, code: err.code });
    }
  },

  async studentImportTemplate(req: any, res: any) {
    const { schoolId } = req.params;
    if (req.user.schoolId !== schoolId && req.user.role !== "SUPER_ADMIN") {
      return res.status(403).json({ error: "Unauthorized" });
    }
    const csv = bulkImportService.studentTemplateCsv();
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="student-import-template.csv"');
    res.send(csv);
  },

  async studentImportTemplateOptions(req: any, res: any) {
    const { schoolId } = req.params;
    if (req.user?.schoolId !== schoolId && req.user?.role !== "SUPER_ADMIN") {
      return res.status(403).json({ error: "Unauthorized" });
    }
    const options = await bulkImportService.studentTemplateOptions(schoolId);
    res.json(options);
  },

  async studentImportTemplateBundle(req: any, res: any) {
    const { schoolId } = req.params;
    if (req.user.schoolId !== schoolId && req.user.role !== "SUPER_ADMIN") {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const archive = await bulkImportService.studentTemplateBundle(schoolId);
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", 'attachment; filename="student-import-template.zip"');
      res.setHeader("Cache-Control", "private, no-store");
      res.send(archive);
    } catch {
      res.status(502).json({ error: "Could not build student import template bundle" });
    }
  },

  async previewStudentImport(req: any, res: any) {
    const { schoolId } = req.params;
    try {
      if (req.user.schoolId !== schoolId && req.user.role !== "SUPER_ADMIN") {
        return res.status(403).json({ error: "Unauthorized" });
      }
      const preview = await bulkImportService.previewStudents(schoolId, req.body);
      res.json(preview);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Preview failed" });
    }
  },

  async importStudents(req: any, res: any) {
    const { schoolId } = req.params;
    const sourceFileName = String(req.body?.sourceFileName || "unknown");
    try {
      if (req.user.schoolId !== schoolId && req.user.role !== "SUPER_ADMIN") {
        return res.status(403).json({ error: "Unauthorized" });
      }
      const result = await bulkImportService.importStudents(schoolId, req.body);
      try {
        await logSystemEvent(
          "bulk_students_imported",
          "USERS",
          `Student roster imported: ${result.createdCount} created, ${result.failedCount || 0} failed (${sourceFileName})`,
          "INFO",
          req,
          {
            category: "USER_MGMT",
            entityType: "User",
            schoolId,
            outcome: "SUCCESS",
            dataSensitivity: "PII",
            after: {
              sourceFileName,
              rowCount: result.rowCount,
              validCount: result.validCount,
              createdCount: result.createdCount,
              failedCount: result.failedCount || 0,
              createdIds: result.created.map((row: any) => row.id),
            },
            tags: ["user", "student", "bulk-import"],
          }
        );
      } catch (logErr: any) {
        console.error("Failed to audit student import success", logErr?.message || logErr);
      }
      res.json(result);
    } catch (err: any) {
      try {
        await logSystemEvent(
          "bulk_students_import_failed",
          "USERS",
          `Student roster import failed (${sourceFileName}): ${err?.message || "unknown error"}`,
          "WARNING",
          req,
          {
            category: "USER_MGMT",
            entityType: "User",
            schoolId,
            outcome: "FAILURE",
            dataSensitivity: "PII",
            after: { sourceFileName, reason: err?.message || "Import failed" },
            tags: ["user", "student", "bulk-import", "failure"],
          }
        );
      } catch (logErr: any) {
        console.error("Failed to audit student import failure", logErr?.message || logErr);
      }
      if (err.preview) {
        return res.status(err.status || 400).json({
          ...err.preview,
          error: err.message || "Import failed",
          code: err.code,
          details: err.details,
        });
      }
      res.status(err.status || 400).json({ error: err.message || "Import failed" });
    }
  },

  async staffImportTemplate(req: any, res: any) {
    const { schoolId } = req.params;
    if (req.user.schoolId !== schoolId && req.user.role !== "SUPER_ADMIN") {
      return res.status(403).json({ error: "Unauthorized" });
    }
    const csv = bulkImportService.staffTemplateCsv();
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="staff-import-template.csv"');
    res.send(csv);
  },

  async staffImportTemplateOptions(req: any, res: any) {
    const { schoolId } = req.params;
    if (req.user?.schoolId !== schoolId && req.user?.role !== "SUPER_ADMIN") {
      return res.status(403).json({ error: "Unauthorized" });
    }
    res.json(
      await bulkImportService.staffTemplateOptions(req.params.schoolId, req.user?.role)
    );
  },

  async previewStaffImport(req: any, res: any) {
    const { schoolId } = req.params;
    try {
      if (req.user.schoolId !== schoolId && req.user.role !== "SUPER_ADMIN") {
        return res.status(403).json({ error: "Unauthorized" });
      }
      const preview = await bulkImportService.previewStaff(schoolId, req.body, req.user?.role);
      res.json(preview);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Preview failed" });
    }
  },

  async importStaff(req: any, res: any) {
    const { schoolId } = req.params;
    const sourceFileName = String(req.body?.sourceFileName || "unknown");
    try {
      if (req.user.schoolId !== schoolId && req.user.role !== "SUPER_ADMIN") {
        return res.status(403).json({ error: "Unauthorized" });
      }
      const result = await bulkImportService.importStaff(schoolId, req.body, req.user?.role);
      try {
        await logSystemEvent(
          "bulk_staff_imported",
          "USERS",
          `Staff roster imported: ${result.createdCount} created (${sourceFileName})`,
          "INFO",
          req,
          {
            category: "USER_MGMT",
            entityType: "User",
            schoolId,
            outcome: "SUCCESS",
            dataSensitivity: "PII",
            after: {
              sourceFileName,
              rowCount: result.rowCount,
              createdCount: result.createdCount,
              createdIds: result.created.map((row: any) => row.id),
            },
            tags: ["user", "staff", "bulk-import"],
          }
        );
      } catch (logErr: any) {
        console.error("Failed to audit staff import success", logErr?.message || logErr);
      }
      res.json(result);
    } catch (err: any) {
      try {
        await logSystemEvent(
          "bulk_staff_import_failed",
          "USERS",
          `Staff roster import failed (${sourceFileName}): ${err?.message || "unknown error"}`,
          "WARNING",
          req,
          {
            category: "USER_MGMT",
            entityType: "User",
            schoolId,
            outcome: "FAILURE",
            dataSensitivity: "PII",
            after: { sourceFileName, reason: err?.message || "Import failed" },
            tags: ["user", "staff", "bulk-import", "failure"],
          }
        );
      } catch (logErr: any) {
        console.error("Failed to audit staff import failure", logErr?.message || logErr);
      }
      if (err.preview) {
        return res.status(err.status || 400).json(err.preview);
      }
      res.status(err.status || 400).json({ error: err.message || "Import failed" });
    }
  },

  async teacherImportTemplate(req: any, res: any) {
    const { schoolId } = req.params;
    if (req.user?.schoolId !== schoolId && req.user?.role !== "SUPER_ADMIN") {
      return res.status(403).json({ error: "Unauthorized" });
    }
    const csv = bulkImportService.teacherTemplateCsv();
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="teacher-import-template.csv"');
    res.send(csv);
  },

  async teacherImportTemplateOptions(req: any, res: any) {
    const { schoolId } = req.params;
    if (req.user?.schoolId !== schoolId && req.user?.role !== "SUPER_ADMIN") {
      return res.status(403).json({ error: "Unauthorized" });
    }
    res.json(bulkImportService.teacherTemplateOptions());
  },

  async previewTeacherImport(req: any, res: any) {
    const { schoolId } = req.params;
    try {
      if (req.user?.schoolId !== schoolId && req.user?.role !== "SUPER_ADMIN") {
        return res.status(403).json({ error: "Unauthorized" });
      }
      const preview = await bulkImportService.previewTeachers(schoolId, req.body);
      res.json(preview);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Preview failed" });
    }
  },

  async importTeacherImport(req: any, res: any) {
    const { schoolId } = req.params;
    const sourceFileName = sanitizeImportFileName(req.body?.sourceFileName);
    try {
      if (req.user?.schoolId !== schoolId && req.user?.role !== "SUPER_ADMIN") {
        return res.status(403).json({ error: "Unauthorized" });
      }
      const result = await bulkImportService.importTeachers(schoolId, req.body);
      try {
        await logSystemEvent(
          "bulk_teachers_imported",
          "USERS",
          `Teacher roster imported: ${result.createdCount} created (${sourceFileName})`,
          "INFO",
          req,
          {
            category: "USER_MGMT",
            entityType: "User",
            schoolId,
            outcome: "SUCCESS",
            dataSensitivity: "PII",
            after: {
              sourceFileName,
              rowCount: result.rowCount,
              createdCount: result.createdCount,
              createdIds: result.created.map((row: any) => row.id),
            },
            tags: ["user", "teacher", "bulk-import"],
          }
        );
      } catch (logErr: any) {
        console.error("Failed to audit teacher import success", logErr?.message || logErr);
      }
      res.json(result);
    } catch (err: any) {
      const reason =
        err?.code === "QUOTA_EXCEEDED"
          ? "Staff seat limit reached"
          : err?.code === "VALIDATION_FAILED"
            ? "Teacher import validation failed"
            : "Teacher import failed";
      try {
        await logSystemEvent(
          "bulk_teachers_import_failed",
          "USERS",
          `Teacher roster import failed (${sourceFileName}): ${reason}`,
          "WARNING",
          req,
          {
            category: "USER_MGMT",
            entityType: "User",
            schoolId,
            outcome: "FAILURE",
            dataSensitivity: "PII",
            after: { sourceFileName, reason, code: err?.code || "IMPORT_FAILED" },
            tags: ["user", "teacher", "bulk-import", "failure"],
          }
        );
      } catch (logErr: any) {
        console.error("Failed to audit teacher import failure", logErr?.message || logErr);
      }
      if (err.preview) {
        return res.status(err.status || 400).json({
          ...err.preview,
          error: reason,
          code: err.code,
          details: err.details,
        });
      }
      res.status(err.status || 400).json({ error: reason, code: err.code });
    }
  },
};

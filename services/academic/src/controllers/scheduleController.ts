import type { Response } from "express";
import { scheduleService } from "../services/scheduleService";

function userFromReq(req: any) {
  const user = req.user;
  if (!user?.id || !user?.schoolId || !user?.role) return null;
  return {
    id: user.id,
    schoolId: user.schoolId,
    role: user.role,
    capabilities: Array.isArray(user.capabilities) ? user.capabilities : null,
  };
}

function sendError(res: Response, error: any, fallback: string) {
  const status = error.status || 500;
  const body: Record<string, unknown> = { error: error.message || fallback };
  if (error.conflicts) body.conflicts = error.conflicts;
  if (error.code) body.code = error.code;
  if (error.entries != null) body.entries = error.entries;
  return res.status(status).json(body);
}

export const scheduleController = {
  async listBellSchedules(req: any, res: Response) {
    try {
      const user = userFromReq(req);
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      const schoolId = req.params.schoolId || user.schoolId;
      const rows = await scheduleService.listBellSchedules(schoolId);
      return res.json(rows);
    } catch (error: any) {
      return sendError(res, error, "Failed to list bell schedules");
    }
  },

  async ensureBellSchedule(req: any, res: Response) {
    try {
      const user = userFromReq(req);
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      const row = await scheduleService.ensureDefaultBellSchedule(user);
      return res.json(row);
    } catch (error: any) {
      return sendError(res, error, "Failed to ensure bell schedule");
    }
  },

  async createBellSchedule(req: any, res: Response) {
    try {
      const user = userFromReq(req);
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      const row = await scheduleService.createBellSchedule(user, req.body || {});
      return res.status(201).json(row);
    } catch (error: any) {
      return sendError(res, error, "Failed to create bell schedule");
    }
  },

  async getBellSchedule(req: any, res: Response) {
    try {
      const user = userFromReq(req);
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      const row = await scheduleService.getBellSchedule(user.schoolId, req.params.id);
      return res.json(row);
    } catch (error: any) {
      return sendError(res, error, "Failed to load bell schedule");
    }
  },

  async updateBellSchedule(req: any, res: Response) {
    try {
      const user = userFromReq(req);
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      const row = await scheduleService.updateBellSchedule(user, req.params.id, req.body || {});
      return res.json(row);
    } catch (error: any) {
      return sendError(res, error, "Failed to update bell schedule");
    }
  },

  async deleteBellSchedule(req: any, res: Response) {
    try {
      const user = userFromReq(req);
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      await scheduleService.deleteBellSchedule(user, req.params.id);
      return res.json({ ok: true });
    } catch (error: any) {
      return sendError(res, error, "Failed to delete bell schedule");
    }
  },

  async replacePeriods(req: any, res: Response) {
    try {
      const user = userFromReq(req);
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      const periods = Array.isArray(req.body) ? req.body : req.body?.periods;
      const force = Boolean(req.body?.force);
      const daysOfWeek = Array.isArray(req.body?.daysOfWeek)
        ? (req.body.daysOfWeek as number[])
        : undefined;
      const row = await scheduleService.replacePeriods(
        user,
        req.params.id,
        periods || [],
        { force, daysOfWeek }
      );
      return res.json(row);
    } catch (error: any) {
      return sendError(res, error, "Failed to update bell periods");
    }
  },

  async updatePeriod(req: any, res: Response) {
    try {
      const user = userFromReq(req);
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      const row = await scheduleService.updatePeriod(user, req.params.id, req.body || {});
      return res.json(row);
    } catch (error: any) {
      return sendError(res, error, "Failed to update schedule period");
    }
  },

  async listTimetable(req: any, res: Response) {
    try {
      const user = userFromReq(req);
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      const rows = await scheduleService.listTimetable(user, {
        bellScheduleId: req.query.bellScheduleId as string | undefined,
        classroomId: req.query.classroomId as string | undefined,
        classGroupId: req.query.classGroupId as string | undefined,
        teacherId: req.query.teacherId as string | undefined,
        studentId: req.query.studentId as string | undefined,
        date: req.query.date as string | undefined,
        from: req.query.from as string | undefined,
        to: req.query.to as string | undefined,
      });
      return res.json(rows);
    } catch (error: any) {
      return sendError(res, error, "Failed to load timetable");
    }
  },

  async validateTimetable(req: any, res: Response) {
    try {
      const user = userFromReq(req);
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      const result = await scheduleService.validateTimetable(user, req.body || {});
      return res.json(result);
    } catch (error: any) {
      return sendError(res, error, "Failed to validate timetable");
    }
  },

  async slotAvailability(req: any, res: Response) {
    try {
      const user = userFromReq(req);
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      const result = await scheduleService.getSlotAvailability(user, {
        bellScheduleId: String(req.query.bellScheduleId || ""),
        dayOfWeek: req.query.dayOfWeek as string,
        schedulePeriodId: String(req.query.schedulePeriodId || ""),
        classroomId: req.query.classroomId ? String(req.query.classroomId) : undefined,
        subjectId: req.query.subjectId ? String(req.query.subjectId) : undefined,
      });
      return res.json(result);
    } catch (error: any) {
      return sendError(res, error, "Failed to load slot availability");
    }
  },

  async scheduleHealth(req: any, res: Response) {
    try {
      const user = userFromReq(req);
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      const result = await scheduleService.getScheduleHealth(user, {
        bellScheduleId: String(req.query.bellScheduleId || ""),
      });
      return res.json(result);
    } catch (error: any) {
      return sendError(res, error, "Failed to load schedule health");
    }
  },

  async suggestTimetable(req: any, res: Response) {
    try {
      const user = userFromReq(req);
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      const result = await scheduleService.suggestClassSchedule(user, req.body || {});
      return res.json(result);
    } catch (error: any) {
      return sendError(res, error, "Failed to build schedule suggestions");
    }
  },

  async putTimetable(req: any, res: Response) {
    try {
      const user = userFromReq(req);
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      const rows = await scheduleService.putTimetable(user, req.body || {});
      return res.json(rows);
    } catch (error: any) {
      return sendError(res, error, "Failed to save timetable");
    }
  },

  async expandTimetable(req: any, res: Response) {
    try {
      const user = userFromReq(req);
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      const from = String(req.query.from || "");
      const to = String(req.query.to || "");
      const studentId = req.query.studentId as string | undefined;
      const rows = await scheduleService.expandForCalendar(user, from, to, { studentId });
      return res.json(rows);
    } catch (error: any) {
      return sendError(res, error, "Failed to expand timetable");
    }
  },

  async copyClassroom(req: any, res: Response) {
    try {
      const user = userFromReq(req);
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      const rows = await scheduleService.copyClassroomSchedule(user, req.body || {});
      return res.json(rows);
    } catch (error: any) {
      return sendError(res, error, "Failed to copy timetable");
    }
  },

  async autoSchedule(req: any, res: Response) {
    try {
      const user = userFromReq(req);
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      const result = await scheduleService.autoSchedule(user, req.body || {});
      return res.json(result);
    } catch (error: any) {
      return sendError(res, error, "Failed to build schedule suggestions");
    }
  },

  async repairSchedule(req: any, res: Response) {
    try {
      const user = userFromReq(req);
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      const result = await scheduleService.repairSchedule(user, req.body || {});
      return res.json(result);
    } catch (error: any) {
      return sendError(res, error, "Failed to repair schedule");
    }
  },

  async publishTimetable(req: any, res: Response) {
    try {
      const user = userFromReq(req);
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      const result = await scheduleService.publishTimetable(user, req.body || {});
      return res.json(result);
    } catch (error: any) {
      return sendError(res, error, "Failed to publish timetable");
    }
  },

  async listScheduleAudit(req: any, res: Response) {
    try {
      const user = userFromReq(req);
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      const rows = await scheduleService.listScheduleAudit(user, {
        limit: Number(req.query.limit) || undefined,
      });
      return res.json(rows);
    } catch (error: any) {
      return sendError(res, error, "Failed to load schedule history");
    }
  },

  async listSchedulingProfiles(req: any, res: Response) {
    try {
      const user = userFromReq(req);
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      const rows = await scheduleService.listSchedulingProfiles(user);
      return res.json(rows);
    } catch (error: any) {
      return sendError(res, error, "Failed to load teacher scheduling limits");
    }
  },

  async saveSchedulingProfile(req: any, res: Response) {
    try {
      const user = userFromReq(req);
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      const row = await scheduleService.upsertSchedulingProfile(
        user,
        String(req.params.teacherId || ""),
        req.body || {}
      );
      return res.json(row);
    } catch (error: any) {
      return sendError(res, error, "Failed to save teacher scheduling limits");
    }
  },

  async deleteEntry(req: any, res: Response) {
    try {
      const user = userFromReq(req);
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      await scheduleService.deleteEntry(user, req.params.id);
      return res.json({ ok: true });
    } catch (error: any) {
      return sendError(res, error, "Failed to delete timetable entry");
    }
  },
};

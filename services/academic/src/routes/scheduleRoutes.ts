import { Router } from "express";
import {
  authenticate,
  requireCapability,
  requireRoles,
  requireSchoolMembership,
  requireTenant,
  requireResourceTenant,
} from "../middleware/auth";
import { scheduleController } from "../controllers/scheduleController";
import { resourceLoaders } from "../middleware/resourceLoaders";

const router = Router();

const READ_ROLES = [
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "VPI",
  "VPA",
  "REGISTRAR",
  "TEACHER",
  "STUDENT",
  "PARENT",
  "COUNSELOR",
  "IT_ADMIN",
] as const;

const WRITE_ROLES = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI"] as const;

router.get(
  "/api/schools/:schoolId/bell-schedules",
  authenticate,
  requireTenant,
  requireRoles([...READ_ROLES]),
  scheduleController.listBellSchedules
);

router.post(
  "/api/schools/:schoolId/bell-schedules",
  authenticate,
  requireTenant,
  requireCapability("action.schedules.manage", [...WRITE_ROLES]),
  scheduleController.createBellSchedule
);

router.post(
  "/api/schools/:schoolId/bell-schedules/ensure",
  authenticate,
  requireTenant,
  requireRoles([...READ_ROLES]),
  scheduleController.ensureBellSchedule
);

router.get(
  "/api/bell-schedules/:id",
  authenticate,
  requireSchoolMembership,
  requireRoles([...READ_ROLES]),
  requireResourceTenant(resourceLoaders.bellSchedule),
  scheduleController.getBellSchedule
);

router.patch(
  "/api/bell-schedules/:id",
  authenticate,
  requireSchoolMembership,
  requireCapability("action.schedules.manage", [...WRITE_ROLES]),
  requireResourceTenant(resourceLoaders.bellSchedule),
  scheduleController.updateBellSchedule
);

router.delete(
  "/api/bell-schedules/:id",
  authenticate,
  requireSchoolMembership,
  requireCapability("action.schedules.manage", [...WRITE_ROLES]),
  requireResourceTenant(resourceLoaders.bellSchedule),
  scheduleController.deleteBellSchedule
);

router.put(
  "/api/bell-schedules/:id/periods",
  authenticate,
  requireSchoolMembership,
  requireCapability("action.schedules.manage", [...WRITE_ROLES]),
  requireResourceTenant(resourceLoaders.bellSchedule),
  scheduleController.replacePeriods
);

router.patch(
  "/api/schedule-periods/:id",
  authenticate,
  requireSchoolMembership,
  requireCapability("action.schedules.manage", [...WRITE_ROLES]),
  requireResourceTenant(resourceLoaders.schedulePeriod),
  scheduleController.updatePeriod
);

router.get(
  "/api/schools/:schoolId/timetable",
  authenticate,
  requireTenant,
  requireRoles([...READ_ROLES]),
  scheduleController.listTimetable
);

router.put(
  "/api/schools/:schoolId/timetable",
  authenticate,
  requireTenant,
  requireCapability("action.schedules.manage", [...WRITE_ROLES]),
  scheduleController.putTimetable
);

router.post(
  "/api/schools/:schoolId/timetable/validate",
  authenticate,
  requireTenant,
  requireCapability("action.schedules.manage", [...WRITE_ROLES]),
  scheduleController.validateTimetable
);

router.get(
  "/api/schools/:schoolId/timetable/availability",
  authenticate,
  requireTenant,
  requireCapability("action.schedules.manage", [...WRITE_ROLES]),
  scheduleController.slotAvailability
);

router.get(
  "/api/schools/:schoolId/timetable/health",
  authenticate,
  requireTenant,
  requireCapability("action.schedules.manage", [...WRITE_ROLES]),
  scheduleController.scheduleHealth
);

router.post(
  "/api/schools/:schoolId/timetable/suggest",
  authenticate,
  requireTenant,
  requireCapability("action.schedules.manage", [...WRITE_ROLES]),
  scheduleController.suggestTimetable
);

router.get(
  "/api/schools/:schoolId/timetable/expand",
  authenticate,
  requireTenant,
  requireRoles([...READ_ROLES]),
  scheduleController.expandTimetable
);

router.post(
  "/api/schools/:schoolId/timetable/copy",
  authenticate,
  requireTenant,
  requireCapability("action.schedules.manage", [...WRITE_ROLES]),
  scheduleController.copyClassroom
);

router.post(
  "/api/schools/:schoolId/timetable/auto-schedule",
  authenticate,
  requireTenant,
  requireCapability("action.schedules.manage", [...WRITE_ROLES]),
  scheduleController.autoSchedule
);

router.post(
  "/api/schools/:schoolId/timetable/publish",
  authenticate,
  requireTenant,
  requireCapability("action.schedules.manage", [...WRITE_ROLES]),
  scheduleController.publishTimetable
);

router.post(
  "/api/schools/:schoolId/timetable/repair",
  authenticate,
  requireTenant,
  requireCapability("action.schedules.manage", [...WRITE_ROLES]),
  scheduleController.repairSchedule
);

router.get(
  "/api/schools/:schoolId/schedule-audit",
  authenticate,
  requireTenant,
  requireCapability("action.schedules.manage", [...WRITE_ROLES]),
  scheduleController.listScheduleAudit
);

router.get(
  "/api/schools/:schoolId/timetable/scheduling-profiles",
  authenticate,
  requireTenant,
  requireCapability("action.schedules.manage", [...WRITE_ROLES]),
  scheduleController.listSchedulingProfiles
);

router.put(
  "/api/schools/:schoolId/timetable/scheduling-profiles/:teacherId",
  authenticate,
  requireTenant,
  requireCapability("action.schedules.manage", [...WRITE_ROLES]),
  scheduleController.saveSchedulingProfile
);

router.delete(
  "/api/timetable-entries/:id",
  authenticate,
  requireSchoolMembership,
  requireCapability("action.schedules.manage", [...WRITE_ROLES]),
  requireResourceTenant(resourceLoaders.timetableEntry),
  scheduleController.deleteEntry
);

export default router;

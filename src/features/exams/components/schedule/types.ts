export type Classroom = { id: string; name: string; grade?: string; subject?: string };

export type StaffMember = { id: string; name?: string; email?: string; role?: string };

export type Proctor = {
  userId: string;
  role: string;
  name?: string | null;
  email?: string | null;
};

export type Venue = { id: string; name: string; capacity: number; isActive: boolean };

export type AutoProposal = {
  classId: string;
  startAt: string;
  endAt: string;
  venueIds: string[];
  proctors: { userId: string; role: string }[];
};

export type ScheduleRow = {
  id: string;
  examId: string;
  classId: string | null;
  room: string | null;
  session: string | null;
  invigilatorId: string | null;
  venues?: Array<{ id: string; venueId: string; name: string | null; capacity: number }>;
  startAt: string;
  endAt: string;
  note: string | null;
  synthetic?: boolean;
};

export type ConflictPreview = {
  ok: boolean;
  conflicts: any[];
  totalCapacity?: number;
  rosterSize?: number;
} | null;

export const PROCTOR_ROLES = ["INVIGILATOR", "LEAD", "IT_SUPPORT"] as const;

export function datetimeLocal(value?: string | null): string {
  if (!value) return "";
  if (value.includes("T")) return value.substring(0, 16);
  return value.substring(0, 10);
}

export const emptyForm = () => ({
  classId: "",
  room: "",
  session: "",
  startAt: "",
  endAt: "",
  note: "",
});

export type ScheduleForm = ReturnType<typeof emptyForm>;

export type ScheduleTab = "details" | "venues" | "proctors" | "auto" | "seating";

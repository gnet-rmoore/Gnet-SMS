import React from "react";
import { useAuthStore } from "../../../store/authStore";
import { unwrapItems } from "../../../lib/apiEnvelope";
import { classroomsApi } from "../../classrooms/api";
import { workspaceApi } from "../../classroom-workspace/api";
import { examsApi } from "../../exams/api";

/**
 * Exam and classroom choices shared by document generation and preview.
 *
 * Classrooms are reduced to homerooms: a subject room maps to its parent, so
 * the picker lists the class a document is generated for, not every room.
 * Selections keep an externally supplied value (deep link) and otherwise
 * default to the first option.
 */
export function useDocumentScopeOptions(input: {
  initialExamId?: string;
  initialClassId?: string;
} = {}) {
  const { school, user } = useAuthStore();
  const [exams, setExams] = React.useState<any[]>([]);
  const [classrooms, setClassrooms] = React.useState<any[]>([]);
  const [examId, setExamId] = React.useState(input.initialExamId || "");
  const [classId, setClassId] = React.useState(input.initialClassId || "");

  React.useEffect(() => {
    if (!school?.id) return;
    void examsApi
      .list(school.id)
      .then((raw: any) => {
        const list = Array.isArray(raw) ? raw : Array.isArray(raw?.items) ? raw.items : [];
        setExams(list);
        setExamId((current) => current || list[0]?.id || "");
      })
      .catch(() => setExams([]));
    void (user?.role === "TEACHER"
      ? workspaceApi.fetchMyClassrooms()
      : classroomsApi.fetchClassrooms(school.id))
      .then((raw: any) => {
        const allRooms = unwrapItems<any>(raw);
        const byId = new Map(allRooms.map((room: any) => [room.id, room]));
        const homeroomIds = new Set<string>();
        for (const room of allRooms) {
          if (!room.id) continue;
          if (!room.subjectId) homeroomIds.add(room.id);
          else if (room.parentClassroomId) homeroomIds.add(room.parentClassroomId);
        }
        const rooms = [...homeroomIds].map(
          (id) => byId.get(id) || { id, name: id }
        );
        setClassrooms(rooms);
        setClassId((current) => current || rooms[0]?.id || "");
      })
      .catch(() => setClassrooms([]));
  }, [school?.id, user?.role]);

  return { exams, classrooms, examId, classId, setExamId, setClassId };
}

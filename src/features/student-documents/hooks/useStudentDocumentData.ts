import React from "react";
import { useAuthStore } from "../../../store/authStore";
import { useParentChild } from "../../../context/ParentChildContext";
import { api } from "../../../services/api";
import { resolveDocumentStudentId } from "../lib/documentStudent";

/**
 * One read model for the Grade Sheet and Report Card pages.
 *
 * Resolves the viewer's student exactly once:
 * - parent → linked child (URL only if it belongs to them)
 * - student → self
 * - staff → route student
 *
 * Family viewers never call the staff-only user profile endpoint; their name
 * and stream come from the linked-children context.
 */
export function useStudentDocumentData(input: {
  examId?: string;
  paramStudentId?: string;
  /**
   * Document pages: omit subjects that are stream-scoped to another stream
   * (the class-subject exception keeps them). The server applies the rule.
   */
  streamEligible?: boolean;
}) {
  const { user, school } = useAuthStore();
  const { children, studentId: parentStudentId, selectChild, loading: childrenLoading } = useParentChild();
  const isParent = user?.role === "PARENT";
  const isStudent = user?.role === "STUDENT";

  const studentId = resolveDocumentStudentId({
    role: user?.role,
    userId: user?.id,
    paramStudentId: input.paramStudentId,
    parentStudentId,
    childIds: children.map((child) => child.id),
  });

  const [grades, setGrades] = React.useState<any[]>([]);
  const [exam, setExam] = React.useState<any>(null);
  const [legends, setLegends] = React.useState<any[]>([]);
  const [profile, setProfile] = React.useState<any>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState("");
  const [revision, setRevision] = React.useState(0);

  React.useEffect(() => {
    let cancelled = false;
    if (!studentId) {
      setGrades([]);
      setExam(null);
      setLegends([]);
      setProfile(null);
      // A parent's child list may still be in flight; do not flash an empty
      // document before it settles.
      setLoading(Boolean(isParent && childrenLoading));
      return () => {
        cancelled = true;
      };
    }
    setLoading(true);
    setError("");
    setGrades([]);
    setExam(null);
    setLegends([]);
    setProfile(null);
    (async () => {
      try {
        const [gradesResult, examResult, legendsResult] = await Promise.all([
          api.get(
            `/api/students/${studentId}/grades?streamEligible=${
              input.streamEligible === false ? "0" : "1"
            }`
          ),
          input.examId
            ? api.get(`/api/exams/${input.examId}`).catch(() => null)
            : Promise.resolve(null),
          school?.id
            ? api.get(`/api/schools/${school.id}/grade-legends`).catch(() => [])
            : Promise.resolve([]),
        ]);
        if (cancelled) return;
        setGrades(Array.isArray(gradesResult) ? gradesResult : []);
        setExam(examResult);
        setLegends(Array.isArray(legendsResult) ? legendsResult : []);

        let nextProfile: any = null;
        if (isParent) {
          nextProfile = children.find((child) => child.id === studentId) || null;
        } else if (studentId === user?.id) {
          nextProfile = user || null;
        } else {
          nextProfile = await api.get(`/api/users/${studentId}`).catch(() => null);
        }
        if (!cancelled) setProfile(nextProfile);
      } catch (err: any) {
        if (!cancelled) {
          setError(err?.message || "Failed to load document data");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    studentId,
    input.examId,
    input.streamEligible,
    school?.id,
    isParent,
    children,
    childrenLoading,
    user,
    revision,
  ]);

  const viewingOtherStudent = Boolean(
    input.paramStudentId && input.paramStudentId !== user?.id
  );
  const studentName =
    profile?.name ||
    profile?.fullName ||
    grades[0]?.student?.name ||
    (isParent || viewingOtherStudent ? "" : user?.name) ||
    "";

  return {
    studentId,
    studentName,
    studentStream: profile?.stream || null,
    studentProfile: profile,
    grades,
    exam,
    legends,
    loading,
    error,
    refetch: () => setRevision((value) => value + 1),
    isParent,
    isStudent,
    children,
    selectChild,
  };
}

import React from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useAuthStore } from "../../store/authStore";
import { motion } from "motion/react";
import { 
  GraduationCap, 
  BookOpen, 
  Calendar, 
  CheckCircle2, 
  TrendingUp, 
  AlertCircle,
  FileText,
  ChevronRight,
  Award
} from "lucide-react";
import { format } from "date-fns";
import { ChildSwitcher } from "../../components/ChildSwitcher";
import { useParentChild } from "../../context/ParentChildContext";
import { PageShell, PageHeader, Button, DataTable, dataTableClass } from "../../components/ui";
import { resolveGradebookCategories } from "../../lib/gradebookConfig";

interface GradeEntry {
  id: string;
  score: number | null;
  maxScore?: number | null;
  scorePercent?: number | null;
  status: string;
  examId?: string | null;
  exam?: { id?: string; title: string; startDate: string } | null;
  examComponent?: {
    id: string;
    componentType: string;
    label: string;
    shortCode: string;
    periodId?: string | null;
  } | null;
  subject: { name: string; code: string };
  classroom?: { name: string } | null;
}

export const StudentGrades = () => {
  const { studentId: paramStudentId } = useParams();
  const navigate = useNavigate();
  const { user, accessToken, school } = useAuthStore();
  const slugPrefix = school?.slug ? `/${school.slug}` : "";
  const [grades, setGrades] = React.useState<GradeEntry[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [studentName, setStudentName] = React.useState("");
  const [studentStream, setStudentStream] = React.useState<string | null>(null);
  const requestRef = React.useRef(0);
  const { children, studentId: parentStudentId, selectChild, loading: childrenLoading } = useParentChild();

  const isParent = user?.role === "PARENT";
  // The release notification links to a specific child; honour it when it is
  // one of this parent's children (the API re-checks the link).
  const studentId = isParent
    ? paramStudentId && children.some((child) => child.id === paramStudentId)
      ? paramStudentId
      : parentStudentId
    : paramStudentId || user?.id;

  const fetchGrades = React.useCallback(async () => {
    if (!studentId) return;
    const requestId = ++requestRef.current;
    setLoading(true);
    setGrades([]);
    setStudentName("");
    setStudentStream(null);
    try {
      const response = await fetch(`/api/students/${studentId}/grades`, {
        headers: {
          'Authorization': `Bearer ${accessToken}`
        }
      });
      if (requestId !== requestRef.current) return;
      if (response.ok) {
        const data = await response.json();
        if (requestId === requestRef.current) setGrades(data);
      }

      // Parent-safe child name comes from the linked-children response.
      if (isParent) {
        const child = children.find((c) => c.id === studentId);
        if (requestId === requestRef.current) {
          setStudentName(child?.name || "");
          setStudentStream(child?.stream || null);
        }
      } else if (paramStudentId && paramStudentId !== user?.id) {
        const userRes = await fetch(`/api/users/${paramStudentId}`, { headers: { Authorization: `Bearer ${accessToken}` } });
        if (requestId !== requestRef.current) return;
        if (userRes.ok) {
          const viewed = await userRes.json();
          if (requestId === requestRef.current) {
            setStudentName(viewed.name);
            setStudentStream(viewed.stream || null);
          }
        }
      } else {
        setStudentName(user?.name || "");
        setStudentStream(user?.stream || null);
      }
    } catch (error) {
      console.error("Failed to fetch grades:", error);
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, [studentId, accessToken, user?.id, user?.name, paramStudentId, children, isParent]);

  React.useEffect(() => {
    fetchGrades();
  }, [fetchGrades]);

  // Group grades by exam, or by assessment when they are periodic grades.
  const groupedGrades = grades.reduce((acc, grade) => {
    const key = grade.examId || grade.examComponent?.id || "other";
    if (!acc[key]) {
      acc[key] = {
        id: key,
        examId: grade.examId || null,
        title:
          grade.exam?.title ||
          grade.examComponent?.label ||
          grade.examComponent?.shortCode ||
          "Period grades",
        date: grade.exam?.startDate || "",
        grades: [],
      };
    }
    acc[key].grades.push(grade);
    return acc;
  }, {} as Record<
    string,
    {
      id: string;
      examId: string | null;
      title: string;
      date: string;
      grades: GradeEntry[];
    }
  >);

  const examList = Object.values(groupedGrades).sort((a, b) =>
    (b.date ? new Date(b.date).getTime() : 0) - (a.date ? new Date(a.date).getTime() : 0)
  );

  const getExamAverage = (examGrades: GradeEntry[]) => {
    let columns: Array<{ id: string; name: string; code: string; weightPct: number; isActive?: boolean }> =
      resolveGradebookCategories(
        school?.gradebookConfig,
        school?.streamEnforcement ? studentStream : null,
        {
          componentType: examGrades[0]?.examComponent?.componentType ?? null,
          shortCode: examGrades[0]?.examComponent?.shortCode ?? null,
        }
      )
        .filter((c) => c.isActive !== false)
        .map((c) => ({
          id: c.id || c.shortCode || c.code || "",
          name: c.label || c.name || "",
          code: c.shortCode || c.code || "",
          weightPct: Number(c.weightPct) || 0,
          isActive: c.isActive,
        }));
    if (columns.length === 0) {
      columns = [
        { id: "homework", name: "Homework", code: "HW", weightPct: 20 },
        { id: "quizzes", name: "Quizzes", code: "QZ", weightPct: 20 },
        { id: "classwork", name: "Class Work", code: "CW", weightPct: 10 },
        { id: "midterm", name: "Midterm Exam", code: "MID", weightPct: 20 },
        { id: "final", name: "Final Exam", code: "FIN", weightPct: 30 }
      ];
    }

    const subjectsMap: Record<string, {
      subject: { name: string; code: string };
      scores: Record<string, number[]>;
    }> = {};

    examGrades.forEach((grade: any) => {
      const subCode = grade.subject.code;
      if (!subjectsMap[subCode]) {
        subjectsMap[subCode] = {
          subject: grade.subject,
          scores: {}
        };
      }
      const compCode = grade.examComponent?.shortCode || grade.examComponent?.componentType || "FIN";
      if (!subjectsMap[subCode].scores[compCode]) {
        subjectsMap[subCode].scores[compCode] = [];
      }
      subjectsMap[subCode].scores[compCode].push(grade.scorePercent ?? grade.score ?? 0);
    });

    const subjectsList = Object.values(subjectsMap);

    let totalWeightedAvgSum = 0;
    let subjectsWithScoresCount = 0;

    subjectsList.forEach(subData => {
      let weightedSum = 0;
      let weightTotal = 0;
      let hasScores = false;

      columns.forEach(col => {
        const scores = subData.scores[col.code];
        if (scores && scores.length > 0) {
          const avg = scores.reduce((s, val) => s + val, 0) / scores.length;
          weightedSum += avg * (col.weightPct / 100);
          weightTotal += (col.weightPct / 100);
          hasScores = true;
        }
      });

      const finalAvg = hasScores && weightTotal > 0
        ? Math.round((weightedSum / weightTotal) * 10) / 10
        : (Object.values(subData.scores).flat().length > 0
           ? Math.round((Object.values(subData.scores).flat().reduce((s: any, v: any) => s + v, 0) / Object.values(subData.scores).flat().length) * 10) / 10
           : 0);

      if (hasScores || Object.values(subData.scores).flat().length > 0) {
        totalWeightedAvgSum += finalAvg;
        subjectsWithScoresCount++;
      }
    });

    return subjectsWithScoresCount > 0
      ? (totalWeightedAvgSum / subjectsWithScoresCount).toFixed(1)
      : (examGrades.length > 0 ? (examGrades.reduce((sum, g) => sum + (g.score || 0), 0) / examGrades.length).toFixed(1) : "0.0");
  };

  if (loading || (isParent && childrenLoading)) {
    return (
      <div className="flex items-center justify-center h-96">
        <div className="w-12 h-12 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <PageShell width="wide" className="pb-20">
      <PageHeader
        title={studentId && studentId !== user?.id ? `${studentName}'s Grade Sheet` : "My Grade Sheet"}
        subtitle="Academic performance and examination results"
        actions={
          <>
            {isParent && (
              <ChildSwitcher
                children={children}
                studentId={studentId || ""}
                onChange={(childId) => {
                  selectChild(childId);
                  navigate(`${slugPrefix}/grades/${childId}`);
                }}
              />
            )}
            <div className="flex items-center gap-3 px-4 py-2 bg-white border border-slate-200 rounded-2xl shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)]">
              <Award className="w-5 h-5 text-indigo-600" />
              <div>
                <p className="text-xs font-black uppercase tracking-widest text-slate-400">Overall Status</p>
                <p className="text-sm font-bold text-slate-900">Good Standing</p>
              </div>
            </div>
          </>
        }
      />

      {examList.length > 0 ? (
        <div className="space-y-8">
          {examList.map((exam, idx) => (
            <motion.div 
              key={exam.id}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: idx * 0.1 }}
              className="bg-white rounded-[32px] shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] border border-slate-100 overflow-hidden"
            >
              <div className="p-6 bg-slate-50 border-b border-slate-100 flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 bg-white rounded-2xl border border-slate-200 flex items-center justify-center text-indigo-600 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)]">
                    <FileText className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-slate-900">{exam.title}</h3>
                    <p className="text-sm text-slate-500 font-medium">
                      {exam.date
                        ? `Exam date ${format(new Date(exam.date), "PPP")}`
                        : "Approved grades"}
                    </p>
                  </div>
                </div>
                <div className="hidden sm:flex items-center gap-6">
                  <div className="text-right">
                    <p className="text-xs font-black uppercase tracking-widest text-slate-400">Average</p>
                    <p className="text-lg font-bold text-indigo-600">
                      {getExamAverage(exam.grades)}%
                    </p>
                  </div>
                  {exam.examId ? (
                    <div className="flex flex-col sm:flex-row gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="compact"
                        onClick={() => navigate(`${slugPrefix}/gradesheet/${exam.examId}${studentId ? `/${studentId}` : ""}`)}
                      >
                        <FileText className="w-4 h-4" />
                        Grade Sheet
                      </Button>
                      <Button
                        type="button"
                        variant="primary"
                        size="compact"
                        onClick={() => navigate(`${slugPrefix}/report-card/${exam.examId}${studentId ? `/${studentId}` : ""}`)}
                        className="shadow-lg shadow-indigo-100"
                      >
                        <Award className="w-4 h-4" />
                        Report Card
                      </Button>
                    </div>
                  ) : (
                    <span className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-bold uppercase tracking-widest text-slate-500">
                      Period grades
                    </span>
                  )}
                </div>
              </div>

              <DataTable>
                <table className={dataTableClass.table}>
                  <thead className={dataTableClass.thead}>
                    <tr>
                      <th className={`${dataTableClass.th} w-[34%]`}>Subject</th>
                      <th className={`${dataTableClass.th} w-[26%]`}>Class</th>
                      <th className={`${dataTableClass.th} w-[14%]`}>Score</th>
                      <th className={`${dataTableClass.th} w-[26%]`}>Status</th>
                    </tr>
                  </thead>
                  <tbody className={dataTableClass.tbody}>
                    {exam.grades.map((grade) => (
                      <tr key={grade.id} className="hover:bg-slate-50/50 transition-colors group">
                        <td className={dataTableClass.td}>
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-8 h-8 shrink-0 bg-indigo-50 rounded-lg flex items-center justify-center text-indigo-600 font-bold text-xs">
                              {grade.subject.code}
                            </div>
                            <span className="font-bold text-slate-900 truncate min-w-0">{grade.subject.name}</span>
                          </div>
                        </td>
                        <td className={dataTableClass.td}>
                          <span className="text-sm font-medium text-slate-500 truncate block min-w-0">{grade.classroom?.name || "—"}</span>
                        </td>
                        <td className={dataTableClass.td}>
                          <div className="flex items-center gap-2">
                            <span className={`text-lg font-bold ${
                              (grade.scorePercent ?? grade.score ?? 0) >= 70 ? "text-emerald-600" :
                              (grade.scorePercent ?? grade.score ?? 0) >= 50 ? "text-amber-600" : "text-rose-600"
                            }`}>
                              {grade.scorePercent != null
                                ? `${grade.scorePercent}%`
                                : grade.score !== null && grade.score !== undefined
                                  ? grade.score
                                  : "N/A"}
                            </span>
                            {grade.maxScore != null && (
                              <span className="text-xs font-semibold text-slate-400">
                                / {grade.maxScore}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className={dataTableClass.td}>
                          <div className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 text-emerald-600 rounded-full text-xs font-black uppercase tracking-widest w-fit">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {grade.status === "RELEASED" ? "Released" : "Approved"}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </DataTable>
            </motion.div>
          ))}
        </div>
      ) : (
        <div className="text-center py-20 bg-white rounded-[32px] border-2 border-dashed border-slate-200">
          <div className="w-20 h-20 bg-slate-50 rounded-full flex items-center justify-center mx-auto mb-6 text-slate-300">
            <GraduationCap className="w-10 h-10" />
          </div>
          <h3 className="text-xl font-bold text-slate-900">No Grades Released Yet</h3>
          <p className="text-slate-500 max-w-sm mx-auto mt-2">
            Your examination results will appear here once they have been reviewed and released by the school administration.
          </p>
        </div>
      )}
    </PageShell>
  );
};

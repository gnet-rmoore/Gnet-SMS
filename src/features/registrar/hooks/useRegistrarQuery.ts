import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuthStore } from "../../../store/authStore";
import { registrarApi } from "../api";
import { unwrapItems, fetchAllItems } from "../../../lib/apiEnvelope";

export function useRegistrarQuery() {
  const schoolId = useAuthStore((s) => s.school?.id);
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ["registrar", schoolId],
    enabled: Boolean(schoolId),
    queryFn: async () => {
      if (!schoolId) throw new Error("Missing school");
      const [students, gradeLevels, classrooms] = await Promise.all([
        // All pages: counts, directory search and the returning picker must not be
        // silently limited to the first 50 students.
        fetchAllItems<any>((page, pageSize) =>
          registrarApi.fetchStudents(schoolId, {
            page: String(page),
            pageSize: String(pageSize),
          })
        ),
        registrarApi.fetchGradeLevels(schoolId),
        registrarApi.fetchClassrooms(schoolId),
      ]);
      return {
        students,
        gradeLevels: unwrapItems<{ id: string; name: string }>(gradeLevels),
        classrooms: Array.isArray(classrooms) ? classrooms : [],
      };
    },
  });

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["registrar", schoolId] });

  return {
    ...query,
    students: query.data?.students ?? [],
    gradeLevels: query.data?.gradeLevels ?? [],
    classrooms: query.data?.classrooms ?? [],
    loading: query.isLoading,
    gradeLevelsLoading: query.isLoading,
    gradeLevelsError: query.error,
    refetchAll: () => query.refetch(),
    invalidate,
  };
}

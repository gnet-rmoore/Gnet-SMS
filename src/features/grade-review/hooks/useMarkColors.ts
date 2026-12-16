import { useQuery } from "@tanstack/react-query";
import { useAuthStore } from "../../../store/authStore";
import {
  legendGradeColors,
  passThresholdFromScales,
  pickLegendScales,
} from "../../../lib/gradeLegend";
import { settingsApi } from "../../settings/api";

/**
 * The school's CLASS grade-legend colours and pass mark.
 *
 * One cached query per school: every mark on the Grade Review page reads the
 * same palette. `staleTime: 0` means the next mount re-reads Settings, so a
 * colour change is reflected instead of lingering in the cache.
 */
export function useMarkColors() {
  const schoolId = useAuthStore((state) => state.school?.id);
  const query = useQuery({
    queryKey: ["grade-legends", schoolId],
    enabled: Boolean(schoolId),
    staleTime: 0,
    queryFn: () => settingsApi.fetchGradeLegends(schoolId!),
  });
  const legends = Array.isArray(query.data) ? query.data : [];
  return {
    colors: legendGradeColors(legends),
    threshold: passThresholdFromScales(pickLegendScales(legends)),
  };
}

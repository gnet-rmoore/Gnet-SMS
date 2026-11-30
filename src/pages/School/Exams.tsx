import { useAuthStore } from "../../store/authStore";
import { Exams as ExamsPage } from "../../features/exams/Page";
import { OnlineExamsListPage } from "../../features/online-exam/Page";

export const Exams = () => {
  const { user } = useAuthStore();
  if (user?.role === "PARENT") return <OnlineExamsListPage />;
  return <ExamsPage />;
};

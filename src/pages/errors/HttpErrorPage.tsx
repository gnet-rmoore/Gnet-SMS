import {
  AlertTriangle,
  Clock,
  Gauge,
  Info,
  LogIn,
  type LucideIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { ErrorPageShell } from "../../components/errors/ErrorPageShell";
import { useErrorHomePath } from "../../lib/errorHomePath";
import {
  parseHttpErrorStatus,
  type HttpErrorStatus,
} from "../../lib/httpErrorStatuses";
import ForbiddenPage from "./ForbiddenPage";
import NotFoundPage from "./NotFoundPage";
import ServerErrorPage from "./ServerErrorPage";

const pageDetails: Record<
  Exclude<HttpErrorStatus, 403 | 404 | 500>,
  { icon: LucideIcon; tone: "rose" | "amber" | "slate" | "indigo" }
> = {
  400: { icon: AlertTriangle, tone: "amber" },
  401: { icon: LogIn, tone: "indigo" },
  408: { icon: Clock, tone: "amber" },
  429: { icon: Gauge, tone: "rose" },
  502: { icon: AlertTriangle, tone: "amber" },
  503: { icon: AlertTriangle, tone: "amber" },
  504: { icon: Clock, tone: "amber" },
};

/** Branded full-page explanations for common HTTP errors. */
export default function HttpErrorPage() {
  const { status } = useParams<{ status: string }>();
  const { t } = useTranslation(["public", "common"]);
  const home = useErrorHomePath();

  const code = parseHttpErrorStatus(status);
  if (code === null) return <NotFoundPage />;

  if (code === 403) return <ForbiddenPage />;
  if (code === 404) return <NotFoundPage />;
  if (code === 500) return <ServerErrorPage />;

  const details = pageDetails[code];
  const prefix = `public:errorPages.http.${code}`;

  return (
    <ErrorPageShell
      langId={`error-${code}-lang`}
      tone={details.tone}
      icon={details.icon}
      code={String(code)}
      eyebrow={t(`${prefix}.eyebrow`)}
      title={t(`${prefix}.title`)}
      body={t(`${prefix}.body`)}
      hints={[{ icon: Info, text: t(`${prefix}.hint`) }]}
      secondary={{ to: home, label: t("public:errorPages.goHome") }}
      primary={
        code === 401
          ? { to: "/login", label: t("public:errorPages.signIn") }
          : {
              label: t("public:errorPages.tryAgain"),
              onClick: () => window.location.reload(),
            }
      }
      footerNote={t("public:errorPages.footerNote")}
    />
  );
}

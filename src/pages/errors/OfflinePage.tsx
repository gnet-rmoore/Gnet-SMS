import React from "react";
import { Info, RefreshCw, Server } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { ErrorPageShell } from "../../components/errors/ErrorPageShell";
import { probeAppReachability } from "../../lib/connectivity";
import { useErrorHomePath } from "../../lib/errorHomePath";

type Props = {
  onRetry?: () => void;
  embedded?: boolean;
};

/** Shown after the same-origin app reachability check fails. */
export default function OfflinePage({ onRetry, embedded = false }: Props) {
  const { t } = useTranslation(["public", "common"]);
  const navigate = useNavigate();
  const home = useErrorHomePath();

  const retry = React.useCallback(async () => {
    if (onRetry) {
      onRetry();
      return;
    }
    if (await probeAppReachability()) {
      navigate(home, { replace: true });
    }
  }, [home, navigate, onRetry]);

  React.useEffect(() => {
    if (onRetry) return;
    let active = true;
    const check = async () => {
      if (await probeAppReachability() && active) {
        navigate(home, { replace: true });
      }
    };
    void check();
    const interval = window.setInterval(() => void check(), 10000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [home, navigate, onRetry]);

  return (
    <ErrorPageShell
      langId="error-offline-lang"
      tone="indigo"
      icon={Server}
      eyebrow={t("public:errorPages.offline.eyebrow")}
      title={t("public:errorPages.offline.title")}
      body={t("public:errorPages.offline.body")}
      hints={[
        { icon: Info, text: t("public:errorPages.offline.hint") },
        { icon: RefreshCw, text: t("public:errorPages.offline.hintRetry") },
      ]}
      primary={{
        label: t("public:errorPages.tryAgain"),
        onClick: () => void retry(),
      }}
      footerNote={t("public:errorPages.footerNote")}
      embedded={embedded}
    />
  );
}

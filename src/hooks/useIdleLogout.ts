import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuthStore } from "../store/authStore";

const ACTIVITY_EVENTS: Array<keyof WindowEventMap> = [
  "mousedown",
  "keydown",
  "touchstart",
  "scroll",
];

/** Never interrupt a student sitting an online exam. */
const EXEMPT_PATH = /\/online-exams\/[^/]+\/take/;

/**
 * Enforces the school's `securityPolicy.sessionIdleMinutes` in the SPA.
 * The policy used to be stored and displayed only; a shared or unattended
 * browser stayed signed in for the whole 8-hour token lifetime.
 */
export function useIdleLogout() {
  const { school, user, accessToken, logout } = useAuthStore();
  const navigate = useNavigate();
  const location = useLocation();
  const idleMinutes = Number(school?.securityPolicy?.sessionIdleMinutes) || 0;
  const lastActivityRef = useRef(Date.now());
  const exempt = EXEMPT_PATH.test(location.pathname);

  useEffect(() => {
    if (!accessToken || !user || idleMinutes <= 0 || exempt) return;

    const idleMs = idleMinutes * 60_000;
    lastActivityRef.current = Date.now();
    const onActivity = () => {
      lastActivityRef.current = Date.now();
    };
    for (const event of ACTIVITY_EVENTS) {
      window.addEventListener(event, onActivity, { passive: true });
    }

    let timer = 0;
    const signOut = () => {
      window.clearInterval(timer);
      logout();
      navigate("/login?expired=true", { replace: true });
    };
    const checkIdle = () => {
      if (Date.now() - lastActivityRef.current < idleMs) return;
      signOut();
    };
    // Background tabs throttle timers, so also check the moment the user
    // comes back to the tab.
    const onVisible = () => {
      if (document.visibilityState === "visible") checkIdle();
    };
    document.addEventListener("visibilitychange", onVisible);
    // Check often enough to be close to the policy without polling heavily.
    timer = window.setInterval(checkIdle, 15_000);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      for (const event of ACTIVITY_EVENTS) {
        window.removeEventListener(event, onActivity);
      }
    };
  }, [accessToken, user, idleMinutes, exempt, logout, navigate]);
}

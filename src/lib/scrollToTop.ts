/**
 * Scroll the app's main scroll container (the element that owns scrolling
 * inside the authenticated shell) or the window on public pages.
 */
export function scrollAppToTop(behavior: ScrollBehavior = "auto"): void {
  const appMain =
    typeof document !== "undefined" ? document.getElementById("app-main") : null;
  if (appMain) {
    appMain.scrollTo({ top: 0, left: 0, behavior });
    return;
  }
  if (typeof window !== "undefined") {
    window.scrollTo({ top: 0, left: 0, behavior });
  }
}

/**
 * Clear any leftover service worker from another app on this origin
 * (localhost:8080) so it cannot serve stale HTML for JS/API requests.
 * Separate file to satisfy the app's Content-Security-Policy (no inline JS).
 */
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.getRegistrations().then(function (regs) {
    regs.forEach(function (r) {
      r.unregister();
    });
  });
  if (window.caches && caches.keys) {
    caches.keys().then(function (keys) {
      keys.forEach(function (k) {
        caches.delete(k);
      });
    });
  }
}

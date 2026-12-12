/**
 * Runs before the application bundle, on browsers that may be too old to
 * parse it. Keep this file in plain, old-school JS (no modules, no modern
 * syntax) and keep it as a separate file so the app can enforce a strict
 * Content-Security-Policy without inline scripts.
 */
(function () {
  var supported = true;
  try {
    supported =
      !!window.CSS &&
      !!CSS.supports &&
      CSS.supports("selector(:where(a))") &&
      CSS.supports("selector(:is(a))") &&
      "fetch" in window &&
      "Promise" in window &&
      "Symbol" in window;
  } catch (error) {
    supported = false;
  }
  if (!supported) {
    document.documentElement.className += " unsupported-browser";
  }
})();

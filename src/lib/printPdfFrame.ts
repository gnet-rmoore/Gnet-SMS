/**
 * Print a PDF Blob in an isolated hidden iframe so only the PDF reaches the
 * printer — never the surrounding application chrome (sidebar, toolbars,
 * buttons). The frame and its object URL stay alive through the native print
 * dialog and are released on `afterprint` (or a safe fallback timeout).
 */
export function printPdfBlobInFrame(
  blob: Blob,
  options: { filename?: string; onBlocked?: () => void } = {}
): void {
  const url = URL.createObjectURL(blob);
  let cleaned = false;
  let loaded = false;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    window.clearTimeout(watchdog);
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    if (frame.isConnected) frame.remove();
  };

  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.title = options.filename || "Print document";
  frame.style.position = "fixed";
  frame.style.right = "0";
  frame.style.bottom = "0";
  frame.style.width = "0";
  frame.style.height = "0";
  frame.style.border = "0";
  frame.src = url;

  frame.addEventListener("load", () => {
    loaded = true;
    const win = frame.contentWindow;
    if (!win) {
      cleanup();
      options.onBlocked?.();
      window.open(url, "_blank", "noopener");
      return;
    }
    try {
      win.addEventListener("afterprint", () => cleanup(), { once: true });
    } catch {
      /* cross-window event optional */
    }
    try {
      win.focus();
      win.print();
    } catch {
      // Embedded printing blocked: hand the PDF to the browser viewer.
      cleanup();
      options.onBlocked?.();
      window.open(url, "_blank", "noopener");
      return;
    }
    // Safety net if afterprint never fires (some embedded PDF viewers).
    window.setTimeout(cleanup, 120_000);
  });

  // If the PDF viewer never loads, offer the file in a new tab instead of
  // leaving the user with a dead button.
  const watchdog = window.setTimeout(() => {
    if (loaded || cleaned) return;
    cleanup();
    options.onBlocked?.();
    window.open(url, "_blank", "noopener");
  }, 8000);

  document.body.appendChild(frame);
}

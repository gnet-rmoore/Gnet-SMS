/**
 * Runtime polyfills for APIs that are newer than our minimum supported
 * browsers (Chrome/Edge 88, Firefox 78, Safari 14).
 *
 * Vite transpiles syntax for the build target, but it does not polyfill
 * built-ins. Keep this list small and specific: only APIs the bundle actually
 * uses should be added here.
 */
import "core-js/es/array/at";
import "core-js/es/array/find-last";
import "core-js/es/array/find-last-index";
import "core-js/es/object/has-own";
import "core-js/es/promise/with-resolvers";
import "core-js/es/string/at";
import "core-js/es/typed-array/at";
import "core-js/web/structured-clone";

/**
 * crypto.randomUUID() is Chrome 92+ and only exists in secure contexts.
 * The app uses it to generate React keys (exam papers, online exams), so a
 * missing implementation would crash those screens on older Chromebooks or
 * plain-HTTP deployments.
 */
function installRandomUUID(): void {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || typeof cryptoObj.randomUUID === "function") return;

  const randomUUID = (): string => {
    if (typeof cryptoObj.getRandomValues === "function") {
      const bytes = cryptoObj.getRandomValues(new Uint8Array(16));
      // RFC 4122 version 4 layout.
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }
    return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  };

  try {
    Object.defineProperty(cryptoObj, "randomUUID", {
      value: randomUUID,
      configurable: true,
      writable: true,
    });
  } catch {
    try {
      const proto = Object.getPrototypeOf(cryptoObj);
      if (proto) {
        Object.defineProperty(proto, "randomUUID", {
          value: randomUUID,
          configurable: true,
          writable: true,
        });
      }
    } catch {
      // Frozen crypto object: nothing safe to patch. Every supported browser
      // provides randomUUID or allows the patch above.
    }
  }
}

installRandomUUID();

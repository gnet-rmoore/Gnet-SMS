# Browser compatibility

Gnet SMS runs on school hardware, including older Chromebooks that may be
stuck on an old ChromeOS release. This document records the support floor and
the rules that keep the app usable there.

## Supported browsers

| Browser | Minimum | Notes |
| --- | --- | --- |
| Chrome / Edge | 88 | Oldest engine that supports `:where()` / `:is()`, which Tailwind CSS output depends on. |
| Firefox | 78 | Same CSS baseline. |
| Safari | 14 | Same CSS baseline; `dvh`/`svh` and `@layer` are emulated. |

Browsers below the floor get a clear "Update your browser" screen
(`index.html`) instead of a half-rendered app. On a Chromebook the screen
points users to **Settings → About ChromeOS → Check for updates**.

Chrome 88 was released in January 2021. Any Chromebook that still receives
ChromeOS updates in 2026 is far above this floor; the floor exists for devices
that are pinned to an older release.

## What the build already handles

- **JavaScript syntax** – `build.target` in `vite.config.ts` is pinned to
  `chrome88`, `edge88`, `firefox78`, `safari14`. Vite 6 otherwise defaults to
  Chrome 107+.
- **Modern CSS colors** – the CSS transformer is Lightning CSS with the same
  targets. It converts Tailwind's `oklch()` palette to sRGB fallbacks with
  `@supports` upgrades, adds `-webkit-` prefixes, and downlevels nesting,
  media-query range syntax and `:is()`.
- **`@layer`** – Chrome below 99 drops everything inside a cascade layer, and
  Tailwind v4 puts almost all of its output in layers. The `gnet:legacy-css`
  Vite plugin flattens layers after bundling (order is preserved:
  theme → base → components → utilities).
- **Opacity modifiers** – Tailwind emits an 8-digit-hex fallback before each
  `color-mix()` declaration, so `bg-slate-500/50` still works on Chrome < 111.
- **`@property`** – Tailwind ships a `@supports` fallback that sets the custom
  property defaults on browsers without `@property` support.
- **Viewport units** – `h-screen-safe`, `min-h-screen-safe`,
  `max-h-screen-safe`, `max-h-90-screen-safe`,
  `max-h-screen-safe-minus-nav`, `hero-min-h` and `hero-inner-min-h` are
  defined in `src/index.css` with `100vh` fallbacks for browsers without
  `dvh`/`svh`.
- **Runtime APIs** – `src/lib/polyfills.ts` (imported first in `main.tsx`)
  polyfills the post-ES2020 built-ins used by the app and its dependencies
  (`Array.prototype.at`, `Object.hasOwn`, `structuredClone`,
  `Promise.withResolvers`, …) and provides a `crypto.randomUUID()` fallback
  (Chrome 92+, and missing entirely on plain HTTP origins).

## Known graceful degradations

These features are used somewhere in the stack but are not required for the
app to work. On the floor they are simply ignored:

- `:has()`, container queries, `text-wrap: balance/pretty`, `accent-color`
  (Chrome 93+) and `overflow: clip` (Chrome 90+; a `hidden` fallback is added in
  `src/index.css`).
- SweetAlert2's own dark-theme variables and button hover/active colors use
  `color-mix()`. The app's `.sms-swal-*` overrides use plain colors, so dialogs
  keep their appearance; only unused vendor hover states are lost.
- `scrollbar-width` / `scrollbar-color` (Chrome 121+); the WebKit scrollbar
  styles in `src/index.css` are the fallback.

## Rules for new code

1. **Do not use raw `dvh`/`svh` viewport classes** (`h-[100dvh]`,
   `min-h-[100svh]`, …). Use the `*-screen-safe` classes or add a new one with
   an `@supports` fallback in `src/index.css`.
2. **Do not use `color-mix()` in inline styles or canvas/PDF templates.** Use
   `mixHex()` from `src/features/certificates/lib/color.ts` (or a CSS class,
   where Lightning CSS can add a fallback).
3. **Do not add remote `@import` to CSS files.** Lightning CSS tries to bundle
   it as a local file. Put remote font stylesheets in `index.html` instead.
4. **Treat `:has()`, container queries, `text-wrap: balance` and anchor
   positioning as progressive enhancement.** They are unsupported on the
   floor, so the base layout must still work without them.
5. **Add a polyfill for any built-in newer than ES2020** that you use, in
   `src/lib/polyfills.ts` (core-js module path).
6. **Do not raise the support floor** without updating all of:
   `.browserslistrc`, `CSS_TARGETS`/`JS_TARGETS` in `vite.config.ts`, the
   feature check in `index.html`, and this document.

## Verifying

```bash
npm run build            # production build
npm run test:browser-compat
npm run test:responsive
```

`test:browser-compat` checks the build configuration, the CSS fallbacks, the
polyfills and scans `src/` for unsupported patterns.

To reproduce an old-browser environment, use Chrome DevTools device
emulation for layout, or install an old Chromium build in a VM. The CSS floor
can be approximated by disabling `@layer` support in DevTools, but real
testing on a Chromebook is the final check.

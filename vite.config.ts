import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';
import {legacyCssPlugin} from './scripts/legacy-css';

/*
 * Minimum supported browsers: Chrome/Edge 88, Firefox 78, Safari 14.
 * These are the oldest engines that support the CSS the app is built on
 * (`:where()` / `:is()`), while every newer CSS feature we use is
 * downleveled below or has an explicit fallback. See
 * docs/BROWSER_COMPATIBILITY.md before raising these numbers.
 */
const CSS_TARGETS = {
  chrome: 88 << 16,
  edge: 88 << 16,
  firefox: 78 << 16,
  safari: 14 << 16,
};

const JS_TARGETS = ['chrome88', 'edge88', 'firefox78', 'safari14'];

export default defineConfig({
  plugins: [react(), tailwindcss(), legacyCssPlugin(CSS_TARGETS)],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
  css: {
    // Lightning CSS converts oklch()/lab() colors (Tailwind's default palette)
    // into sRGB fallbacks with @supports upgrades, adds vendor prefixes, and
    // downlevels nesting and media-query range syntax for older browsers.
    transformer: 'lightningcss',
    lightningcss: {
      targets: CSS_TARGETS,
    },
  },
  build: {
    // Vite 6 defaults to Chrome 107+ ("baseline widely available"). Lower it
    // so the JS bundle is parseable on Chrome/Edge 88+ and Firefox 78+.
    target: JS_TARGETS,
  },
  server: {
    // HMR is disabled in AI Studio via DISABLE_HMR env var.
    // Do not modifyâ€”file watching is disabled to prevent flickering during agent edits.
    hmr: process.env.DISABLE_HMR !== 'true',
    port: Number(process.env.VITE_PORT) || 5173,
    proxy: {
      '/api': {
        target: process.env.VITE_API_PROXY || 'http://localhost:8081',
        changeOrigin: true,
      },
      '/socket.io': {
        target: process.env.VITE_API_PROXY || 'http://localhost:8081',
        ws: true,
        changeOrigin: true,
      },
      '/exam-socket': {
        target: process.env.VITE_ACADEMIC_PROXY || 'http://localhost:3015',
        ws: true,
        changeOrigin: true,
      },
    },
  },
});

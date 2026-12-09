import {transform as transformCss} from 'lightningcss';
import postcss from 'postcss';
import type {Plugin} from 'vite';

export type CssTargets = {
  chrome: number;
  edge: number;
  firefox: number;
  safari: number;
};

/**
 * Inline every `@layer` block, preserving document order.
 *
 * Tailwind v4 emits its layers in cascade order (properties → theme → base →
 * components → utilities), so flattening in place keeps the same precedence
 * while making the stylesheet readable by Chrome < 99, which drops layered
 * rules entirely. Unlayered rules keep their position relative to the layers.
 */
export function flattenCascadeLayers(css: string): string {
  const root = postcss.parse(css);
  // A few passes are enough for nested layers; the cap only guards against a
  // malformed input ever looping forever.
  for (let pass = 0; pass < 20; pass++) {
    const layers: postcss.AtRule[] = [];
    root.walkAtRules('layer', (rule) => layers.push(rule));
    if (layers.length === 0) break;
    for (const layer of layers) {
      if (layer.nodes) layer.replaceWith(...layer.nodes);
      else layer.remove();
    }
  }
  return root.toString();
}

/**
 * Vite plugin that flattens cascade layers after the CSS is bundled and then
 * re-minifies it with Lightning CSS for the legacy targets.
 */
export function legacyCssPlugin(targets: CssTargets): Plugin {
  return {
    name: 'gnet:legacy-css',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type !== 'asset' || !file.fileName.endsWith('.css')) continue;
        if (bundle[`${file.fileName}.map`]) {
          this.warn(
            `Skipping legacy CSS flattening for ${file.fileName}: CSS source maps are enabled and would become stale.`,
          );
          continue;
        }
        const source =
          typeof file.source === 'string'
            ? file.source
            : Buffer.from(file.source).toString('utf8');
        const flattened = flattenCascadeLayers(source);
        const {code} = transformCss({
          filename: file.fileName,
          code: Buffer.from(flattened),
          minify: true,
          targets,
        });
        file.source = code.toString();
      }
    },
  };
}

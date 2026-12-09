/**
 * Mix two hex colors in sRGB space, equivalent to the CSS
 * `color-mix()` function with an sRGB color space.
 *
 * `color-mix()` is only supported by Chrome 111+ (and is not supported by
 * html2canvas / older Chromebooks), so certificate templates compute the
 * resulting color in JS instead of relying on it in inline styles.
 *
 * @param color  First color as `#rgb` or `#rrggbb`.
 * @param other  Second color as `#rgb` or `#rrggbb`.
 * @param weight Percentage (0–100) of the first color in the result.
 */
export function mixHex(color: string, other: string, weight: number): string {
  const a = parseHex(color);
  const b = parseHex(other);
  const w = Math.min(100, Math.max(0, weight)) / 100;
  const channel = (index: number) =>
    Math.round(a[index] * w + b[index] * (1 - w));
  return `rgb(${channel(0)}, ${channel(1)}, ${channel(2)})`;
}

function parseHex(hex: string): [number, number, number] {
  let value = hex.trim().replace(/^#/, "");
  if (value.length === 3 || value.length === 4) {
    value = value
      .split("")
      .map((char) => char + char)
      .join("");
  }
  // #rrggbbaa: keep the RGB channels, drop the alpha.
  if (value.length === 8) value = value.slice(0, 6);
  const parsed = parseInt(value, 16);
  if (value.length !== 6 || Number.isNaN(parsed)) return [0, 0, 0];
  return [(parsed >> 16) & 255, (parsed >> 8) & 255, parsed & 255];
}

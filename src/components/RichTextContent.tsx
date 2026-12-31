/**
 * Renders staff-authored "instructions" / rich text across surfaces.
 *
 * The authoring editor (RichTextEditor / Tiptap) stores HTML, but older
 * records and some seeds store plain text with `\n` line breaks. This
 * component renders both correctly:
 *  - HTML content  -> trusted staff markup (same trust model as announcements)
 *  - plain content -> escaped text with line breaks preserved by React
 */
import React from "react";

const HTML_TAG_RE =
  /<(p|br|ul|ol|li|strong|b|em|i|u|s|del|h[1-6]|a|span|div|blockquote|code|pre|img|hr)\b/i;

export function looksLikeRichHtml(value?: string | null): boolean {
  return Boolean(value && HTML_TAG_RE.test(value));
}

/** Strip markup to plain text (used for empty checks / payload normalization). */
export function richTextPlain(value?: string | null): string {
  return String(value || "")
    .replace(/<\s*br\s*\/?\s*>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6])>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** True when the editor value has no visible text (e.g. `<p></p>`). */
export function richTextIsEmpty(value?: string | null): boolean {
  return richTextPlain(value).length === 0;
}

type RichTextContentProps = {
  value?: string | null;
  className?: string;
};

export function RichTextContent({ value, className }: RichTextContentProps) {
  const text = String(value || "");
  if (!text.trim()) return null;

  if (looksLikeRichHtml(text)) {
    return (
      <div
        className={className}
        // Staff-authored content, consistent with the announcements renderer.
        dangerouslySetInnerHTML={{ __html: text }}
      />
    );
  }

  return (
    <div className={className}>
      {text.split("\n").map((line, idx) => (
        <React.Fragment key={idx}>
          {idx > 0 ? <br /> : null}
          {line}
        </React.Fragment>
      ))}
    </div>
  );
}

export default RichTextContent;

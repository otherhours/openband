/** Consistent 1.5px-stroke inline SVG icons and non-color geometric dispatch state glyphs. */

function svg(body: string, size = 18, viewBox = "0 0 20 20", className = ""): string {
  const cls = className ? ` class="${className}"` : "";
  return `<svg${cls} width="${size}" height="${size}" viewBox="${viewBox}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

export const ICONS = {
  plus: svg('<path d="M10 4v12M4 10h12"/>', 16),
  refresh: svg(
    '<path d="M16.5 10a6.5 6.5 0 1 1-1.9-4.6"/><path d="M16.5 4v3.5H13"/>',
    16,
  ),
  sliders: svg(
    '<path d="M4 6h12M4 10h12M4 14h12"/><circle cx="7.5" cy="6" r="1.4" fill="currentColor" stroke="none"/><circle cx="12.5" cy="10" r="1.4" fill="currentColor" stroke="none"/><circle cx="9" cy="14" r="1.4" fill="currentColor" stroke="none"/>',
    16,
  ),
  close: svg('<path d="M5 5l10 10M15 5L5 15"/>', 17),
  external: svg(
    '<path d="M11 4h5v5"/><path d="M16 4l-7.5 7.5"/><path d="M14 11.5V15a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h3.5"/>',
    16,
  ),
  bookmark: svg('<path d="M5.5 3.5h9a1 1 0 0 1 1 1v12l-5.5-3.4-5.5 3.4v-12a1 1 0 0 1 1-1Z"/>', 16),
  bookmarkFilled:
    `<svg width="16" height="16" viewBox="0 0 20 20" fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 3.5h9a1 1 0 0 1 1 1v12l-5.5-3.4-5.5 3.4v-12a1 1 0 0 1 1-1Z"/></svg>`,
  checkCircle: svg('<circle cx="10" cy="10" r="6.5"/><path d="M7.2 10.2l1.9 1.9 3.7-4"/>', 16),
  circle: svg('<circle cx="10" cy="10" r="6.5"/>', 16),
  arrowLeft: svg('<path d="M12.5 5l-5 5 5 5"/>', 16),
  arrowRight: svg('<path d="M7.5 5l5 5-5 5"/>', 16),
  trash: svg(
    '<path d="M4.5 6h11M8 6V4.5a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1V6M6 6l.7 9.2a1 1 0 0 0 1 .8h4.6a1 1 0 0 0 1-.8L14 6"/>',
    15,
  ),
  upload: svg('<path d="M10 13V4M6.5 7.5L10 4l3.5 3.5M4 15.5h12"/>', 15),
  download: svg('<path d="M10 4v9M6.5 9.5L10 13l3.5-3.5M4 15.5h12"/>', 15),
  share: svg(
    '<circle cx="14.5" cy="5.2" r="2.1"/><circle cx="5.5" cy="10" r="2.1"/><circle cx="14.5" cy="14.8" r="2.1"/><path d="M7.4 9l5.2-2.8M7.4 11l5.2 2.8"/>',
    16,
  ),
  copy: svg(
    '<rect x="7" y="7" width="9" height="9" rx="1.5"/><path d="M13 7V5.5A1.5 1.5 0 0 0 11.5 4h-6A1.5 1.5 0 0 0 4 5.5v6A1.5 1.5 0 0 0 5.5 13H7"/>',
    15,
  ),
};

export type RowGlyphState = "unread" | "saved" | "read" | "truncated";

/**
 * Geometric hairline state glyphs (non-color coding):
 * - unread: solid vertical lime bar
 * - saved: open ring with lime stroke
 * - truncated: broken dashed tick (teaser / partial feed)
 * - read: quiet short horizontal dash
 */
export function stateGlyphSvg(state: RowGlyphState): string {
  switch (state) {
    case "saved":
      return '<svg class="state-glyph is-saved" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="4.25" stroke="currentColor" stroke-width="1.75"/></svg>';
    case "truncated":
      return '<svg class="state-glyph is-truncated" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2.5v3.5M8 10v3.5" stroke="currentColor" stroke-width="2" stroke-linecap="square"/></svg>';
    case "unread":
      return '<svg class="state-glyph is-unread" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2.5v11" stroke="currentColor" stroke-width="2.4" stroke-linecap="square"/></svg>';
    case "read":
      return '<svg class="state-glyph is-read" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4.5 8h7" stroke="currentColor" stroke-width="1.4" stroke-linecap="square"/></svg>';
  }
}

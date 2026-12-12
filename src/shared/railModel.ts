/** Pure geometry for the fixed whole-document overview rail. No DOM, no imports. */
export const railConfig = {
  width: 30,
  labelHeight: 22,
  labelGap: 3,
  maxLabels: 14,
  radius: 360,
  /** How far left of the strip the pointer reveals the titles. */
  approach: 90,
  chipSize: 10,
  chipGap: 2,
  minViewport: 14,
} as const;

/** Map a document offset (px from the top of the scroll content) to rail px. */
export function railY(docY: number, scrollHeight: number, railHeight: number) {
  if (!(scrollHeight > 0) || !(railHeight > 0)) return 0;
  return Math.max(0, Math.min(railHeight, (docY / scrollHeight) * railHeight));
}

/** Inverse of railY: the scrollTop that centres the viewport on a rail point. */
export function scrollForRail(
  y: number,
  railHeight: number,
  scrollHeight: number,
  clientHeight: number,
) {
  if (!(railHeight > 0)) return 0;
  const target = (y / railHeight) * scrollHeight - clientHeight / 2;
  return Math.max(0, Math.min(scrollHeight - clientHeight, target));
}

/** The viewport band on the rail. */
export function railViewport(
  scrollTop: number,
  clientHeight: number,
  scrollHeight: number,
  railHeight: number,
) {
  const top = railY(scrollTop, scrollHeight, railHeight);
  const height = Math.max(
    railConfig.minViewport,
    railY(clientHeight, scrollHeight, railHeight),
  );
  return { top: Math.min(top, Math.max(0, railHeight - height)), height };
}

/** Merge annotation chips that would overlap into one chip with a count. */
export function clusterChips<T extends { id: string; y: number }>(
  items: T[],
  size: number = railConfig.chipSize + railConfig.chipGap,
) {
  const sorted = [...items].sort(
    (a, b) => a.y - b.y || a.id.localeCompare(b.id),
  );
  const groups: { y: number; items: T[] }[] = [];
  for (const item of sorted) {
    const last = groups[groups.length - 1];
    if (last && item.y - last.y < size) last.items.push(item);
    else groups.push({ y: item.y, items: [item] });
  }
  return groups;
}

/** Tick length by outline depth: chapters long, subsections shorter. */
export function tickLength(depth: number) {
  return [14, 10, 7, 5][Math.min(Math.max(depth, 0), 3)];
}

/** The last heading at or above a document offset: the section being read. */
export function currentHeading<T extends { y: number }>(
  headings: T[],
  y: number,
) {
  let found: T | undefined;
  for (const h of headings)
    if (h.y <= y + 1 && (!found || h.y >= found.y)) found = h;
  return found;
}

/**
 * Labels that follow the pointer: the headings nearest the cursor, kept in
 * reading order and stacked as one column centred on the pointer, so the
 * closest title sits beside the cursor and its neighbours fan out above and
 * below. Moving the mouse moves the whole stack with it.
 */
export function railLabelStack(
  headings: { id: string; y: number; height?: number }[],
  pointerY: number,
  railHeight: number,
  options: {
    radius?: number;
    max?: number;
    height?: number;
    gap?: number;
  } = {},
) {
  const radius = options.radius ?? railConfig.radius;
  const max = options.max ?? railConfig.maxLabels;
  const fallback = options.height ?? railConfig.labelHeight;
  const gap = options.gap ?? railConfig.labelGap;
  const near = headings
    .map((h, order) => ({
      ...h,
      size: h.height ?? fallback,
      order,
      d: Math.abs(h.y - pointerY),
    }))
    .filter((h) => h.d <= radius)
    .sort((a, b) => a.d - b.d || a.order - b.order)
    .slice(0, max)
    .map((h, rank, all) => ({
      ...h,
      // 0 for the nearest title, rising to 1 for the farthest one shown.
      fade: all.length > 1 ? rank / (all.length - 1) : 0,
    }))
    .sort((a, b) => a.order - b.order);
  if (!near.length) return [];
  const nearest = near.reduce((best, h) => (h.d < best.d ? h : best));
  const offsets: number[] = [];
  let total = 0;
  for (const h of near) {
    offsets.push(total);
    total += h.size + gap;
  }
  total -= gap;
  const index = near.indexOf(nearest);
  let top = pointerY - nearest.size / 2 - offsets[index];
  top = Math.max(0, Math.min(Math.max(0, railHeight - total), top));
  return near.map((h, i) => ({
    id: h.id,
    y: top + offsets[i],
    height: h.size,
    emphasis: h === nearest,
    fade: h.fade,
  }));
}

/** Page number (1-based) shown in the counter: the page at the viewport middle. */
export function pageAt(
  pages: { top: number; height: number }[],
  middle: number,
) {
  for (let i = 0; i < pages.length; i++)
    if (middle < pages[i].top + pages[i].height) return i + 1;
  return pages.length;
}

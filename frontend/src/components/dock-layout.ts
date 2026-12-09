import type { DockLayout } from "@/components/nav-memory"

/**
 * Tabs a phone dock holds, More included: the most a section showed before
 * docks could be arranged (Sales with Kitchen and Warranties).
 */
export const DOCK_TABS_MAX = 5

export type DockTab<T> = {
  item: T
  /** Put in More by the person (or by default). */
  hidden: boolean
  /** Shows in More: hidden, or past the dock's room. */
  inMore: boolean
}

/**
 * A section's dock in the person's order (9 Dec 2026). The saved layout
 * holds only tabs this person can open; a tab it does not know yet takes
 * its default place at the end. One tab always stays in the dock, and tabs
 * past the dock's room go to More, so the dock never grows. `alwaysMore`
 * keeps a place for More even when nothing is in it, so a dock without a
 * + menu can still reach Arrange tabs.
 */
export function arrangeDockTabs<T extends { to: string }>(
  items: readonly T[],
  layout: DockLayout | null,
  hiddenByDefault: (item: T) => boolean,
  options: { alwaysMore?: boolean } = {}
): { tabs: DockTab<T>[]; shown: T[]; more: T[]; showMore: boolean } {
  const byHref = new Map(items.map((item) => [item.to as string, item]))
  const ordered: T[] = []
  for (const href of layout?.order ?? []) {
    const item = byHref.get(href)
    if (item && !ordered.includes(item)) ordered.push(item)
  }
  for (const item of items) if (!ordered.includes(item)) ordered.push(item)
  const known = new Set(layout ? [...layout.order, ...layout.hidden] : [])
  const hiddenSet = new Set(
    ordered
      .filter((item) =>
        known.has(item.to)
          ? (layout?.hidden.includes(item.to) ?? false)
          : hiddenByDefault(item)
      )
      .map((item) => item.to)
  )
  // One tab always stays.
  if (ordered.length > 0 && ordered.every((item) => hiddenSet.has(item.to)))
    hiddenSet.delete(ordered[0]!.to)
  const visible = ordered.filter((item) => !hiddenSet.has(item.to))
  const needsMore =
    visible.length < ordered.length || options.alwaysMore === true
  const room =
    needsMore || visible.length > DOCK_TABS_MAX
      ? DOCK_TABS_MAX - 1
      : DOCK_TABS_MAX
  const shown = visible.slice(0, room)
  const shownSet = new Set(shown)
  const more = ordered.filter((item) => !shownSet.has(item))
  return {
    tabs: ordered.map((item) => ({
      item,
      hidden: hiddenSet.has(item.to),
      inMore: !shownSet.has(item),
    })),
    shown,
    more,
    showMore: more.length > 0 || options.alwaysMore === true,
  }
}

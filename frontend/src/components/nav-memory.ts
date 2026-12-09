import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react"

import { useOptionalAuthUser } from "@/lib/auth"

/**
 * Browser-only memory for the sidebar's Pinned and Recent lists, the Sell
 * sections each person hides from Home's Sell group (4 Dec 2026), which
 * folding groups they closed, and how they arranged each phone dock
 * (9 Dec 2026).
 *
 * One hide/show model serves the whole panel (9 Dec 2026): `hiddenSell` holds
 * hidden Sell sections, and `hiddenRows` the other hidden rows, as
 * `page:<path>` for a page row and `group:<id>` for a whole group (`pinned`,
 * `recent`, `sell`, `stock`). The rail, Home and Settings are never hidden,
 * and hiding only changes what the panel lists: the phone dock, the command
 * palette and the pin target ignore it. `resetSidebar` clears hidden rows,
 * hidden Sell sections and closed groups (never pins, Recent or the dock) and
 * hands back what it cleared, so Undo can put it back.
 *
 * Entries live in `localStorage` under a key scoped by the signed-in user and
 * the current shop, so nothing is shared between staff or across businesses
 * and nothing reaches the server. When storage is unavailable or throws, the
 * lists fall back to an in-memory copy for the page's lifetime. Signed out,
 * both lists are empty and writes are ignored.
 */

export type NavMemoryKind =
  | "page"
  | "customer"
  | "supplier"
  | "invoice"
  | "quote"
  | "item"
  | "device"
  /**
   * A register's saved view (`/invoices?savedView=<id>`, 9 Dec 2026): pinned
   * only, never recorded in Recent, and it keeps the name it was pinned
   * with (view name and register, "Overdue invoices").
   */
  | "view"

export type NavMemoryEntry = {
  /** Full app path including search, e.g. `/customers?customer=abc`. */
  href: string
  label: string
  kind: NavMemoryKind
  /**
   * A pin's own name, chosen by the person (9 Dec 2026). Only pinned records
   * carry one; the record keeps its real name everywhere else.
   */
  customLabel?: string
}

/** One phone dock's arrangement: its tabs in order, and those sent to More. */
export type DockLayout = {
  order: string[]
  hidden: string[]
}

type NavMemoryState = {
  pinned: NavMemoryEntry[]
  recent: NavMemoryEntry[]
  /** Sell section ids hidden from Home's Sell group, in hiding order. */
  hiddenSell: string[]
  /**
   * Other rows hidden from the panel: `page:<path>` or `group:<id>`, in
   * hiding order.
   */
  hiddenRows: string[]
  /** Folding groups the person closed; every group starts open. */
  closedGroups: string[]
  /** Phone dock arrangements by section; a section not here uses its default. */
  dock: Record<string, DockLayout>
}

/**
 * What Reset sidebar cleared, so Undo can put it back: the hidden Sell
 * sections, the other hidden rows and the groups the person had folded.
 */
export type SidebarSnapshot = {
  hiddenSell: string[]
  hiddenRows: string[]
  closedGroups: string[]
}

/** What pinning did: added it, found it already pinned, or found no room. */
/** `unavailable`: no one is signed in to a shop, so nothing can be kept. */
export type PinResult = "added" | "exists" | "full" | "unavailable"

export const NAV_MEMORY_PINNED_MAX = 12
export const NAV_MEMORY_RECENT_MAX = 8
/** More than any shop's sections; a stale id only wastes a slot. */
export const NAV_MEMORY_HIDDEN_MAX = 100
/** Hidden panel rows and groups are few; a stale id only wastes a slot. */
export const NAV_MEMORY_HIDDEN_ROWS_MAX = 60
/** A pin's own name stays short enough to read in one sidebar row. */
export const NAV_MEMORY_LABEL_MAX = 60
const GROUPS_MAX = 20
const DOCK_SECTIONS_MAX = 8
const DOCK_IDS_MAX = 20

const STORAGE_PREFIX = "kawave.nav-memory"
const KINDS: ReadonlySet<string> = new Set<NavMemoryKind>([
  "page",
  "customer",
  "supplier",
  "invoice",
  "quote",
  "item",
  "device",
  "view",
])

const EMPTY_STATE: NavMemoryState = Object.freeze({
  pinned: [] as NavMemoryEntry[],
  recent: [] as NavMemoryEntry[],
  hiddenSell: [] as string[],
  hiddenRows: [] as string[],
  closedGroups: [] as string[],
  dock: {} as Record<string, DockLayout>,
})

const listeners = new Set<() => void>()
/** Last written value per scope; read when `localStorage` is unavailable. */
const memoryFallback = new Map<string, string>()
/** Parsed snapshot per scope, keyed by the raw string it came from. */
const snapshotCache = new Map<
  string,
  { raw: string | null; state: NavMemoryState }
>()

function storageKey(userId: string, businessId: string | undefined): string {
  return `${STORAGE_PREFIX}:${encodeURIComponent(userId)}:${encodeURIComponent(
    businessId ?? "default"
  )}`
}

function readRaw(key: string): string | null {
  try {
    return globalThis.localStorage.getItem(key)
  } catch {
    return memoryFallback.get(key) ?? null
  }
}

/** A trimmed, length-capped pin name, or undefined when there is none. */
function cleanLabel(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  // Whole characters, so a cut never splits an emoji.
  const label = Array.from(value.trim())
    .slice(0, NAV_MEMORY_LABEL_MAX)
    .join("")
    .trim()
  return label === "" ? undefined : label
}

function sanitizeEntry(
  value: unknown,
  keepCustomLabel: boolean
): NavMemoryEntry | null {
  if (!value || typeof value !== "object") return null
  const { href, label, kind, customLabel } = value as Record<string, unknown>
  if (typeof href !== "string" || !href.startsWith("/")) return null
  if (typeof label !== "string" || label.trim() === "") return null
  if (typeof kind !== "string" || !KINDS.has(kind)) return null
  const entry: NavMemoryEntry = {
    href: currentHref(href, kind),
    label,
    kind: kind as NavMemoryKind,
  }
  // Pages always show their name in the current language.
  const own = keepCustomLabel && kind !== "page" ? cleanLabel(customLabel) : ""
  if (own && own !== label) entry.customLabel = own
  return entry
}

const OLD_PARTY_HREF = /^\/parties\/([^/?#]+)(?:\?from=(customer|supplier))?$/
const OLD_DEVICE_HREF = /^\/devices\/([^/?#]+)$/

/**
 * Entries saved before customers and suppliers opened in their register's
 * sheet point at the old profile page; they now open that sheet. Devices
 * saved with their full page now open the way the viewer chose (the
 * register's sheet, or the full page when that is the choice).
 */
function currentHref(href: string, kind: string): string {
  const device = kind === "device" ? OLD_DEVICE_HREF.exec(href) : null
  if (device) return `/devices?device=${device[1]}`
  const match = OLD_PARTY_HREF.exec(href)
  if (!match || (kind !== "customer" && kind !== "supplier")) return href
  const [, id, from] = match
  return (from ?? kind) === "supplier"
    ? `/suppliers?supplier=${id}`
    : `/customers?customer=${id}`
}

function sanitizeList(
  value: unknown,
  max: number,
  keepCustomLabel = false
): NavMemoryEntry[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const entries: NavMemoryEntry[] = []
  for (const item of value) {
    const entry = sanitizeEntry(item, keepCustomLabel)
    if (!entry || seen.has(entry.href)) continue
    seen.add(entry.href)
    entries.push(entry)
    if (entries.length === max) break
  }
  return entries
}

function sanitizeIds(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return []
  const ids = new Set<string>()
  for (const item of value) {
    if (typeof item !== "string" || item.trim() === "") continue
    ids.add(item)
    if (ids.size === max) break
  }
  return [...ids]
}

function sanitizeDock(value: unknown): Record<string, DockLayout> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  const dock: Record<string, DockLayout> = {}
  for (const [section, layout] of Object.entries(value)) {
    if (Object.keys(dock).length === DOCK_SECTIONS_MAX) break
    if (!layout || typeof layout !== "object" || Array.isArray(layout)) continue
    const { order, hidden } = layout as Record<string, unknown>
    dock[section] = {
      order: sanitizeIds(order, DOCK_IDS_MAX),
      hidden: sanitizeIds(hidden, DOCK_IDS_MAX),
    }
  }
  return dock
}

function parseState(raw: string | null): NavMemoryState {
  if (!raw) return EMPTY_STATE
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return EMPTY_STATE
    const { pinned, recent, hiddenSell, hiddenRows, closedGroups, dock } =
      parsed as Record<string, unknown>
    return {
      pinned: sanitizeList(pinned, NAV_MEMORY_PINNED_MAX, true),
      recent: sanitizeList(recent, NAV_MEMORY_RECENT_MAX),
      hiddenSell: sanitizeIds(hiddenSell, NAV_MEMORY_HIDDEN_MAX),
      hiddenRows: sanitizeIds(hiddenRows, NAV_MEMORY_HIDDEN_ROWS_MAX),
      closedGroups: sanitizeIds(closedGroups, GROUPS_MAX),
      dock: sanitizeDock(dock),
    }
  } catch {
    return EMPTY_STATE
  }
}

function readState(key: string): NavMemoryState {
  const raw = readRaw(key)
  const cached = snapshotCache.get(key)
  if (cached && cached.raw === raw) return cached.state
  const state = parseState(raw)
  snapshotCache.set(key, { raw, state })
  return state
}

function writeState(key: string, next: NavMemoryState): void {
  const raw = JSON.stringify(next)
  if (raw === readRaw(key)) return
  memoryFallback.set(key, raw)
  try {
    globalThis.localStorage.setItem(key, raw)
  } catch {
    // Storage unavailable or full: the in-memory copy serves this page.
  }
  for (const listener of listeners) listener()
}

function updateState(
  key: string,
  change: (state: NavMemoryState) => NavMemoryState
): void {
  writeState(key, change(readState(key)))
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(STORAGE_PREFIX)) listener()
  }
  window.addEventListener("storage", onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("storage", onStorage)
  }
}

function sameEntry(a: NavMemoryEntry, b: NavMemoryEntry): boolean {
  return a.href === b.href && a.label === b.label && a.kind === b.kind
}

/** The entry as stored, with no name of its own (Recent never keeps one). */
function plainEntry(entry: NavMemoryEntry): NavMemoryEntry {
  return { href: entry.href, label: entry.label, kind: entry.kind }
}

function withPin(state: NavMemoryState, entry: NavMemoryEntry): NavMemoryState {
  const existing = state.pinned.findIndex((item) => item.href === entry.href)
  if (existing >= 0) {
    const current = state.pinned[existing]!
    if (sameEntry(current, entry)) return state
    const pinned = [...state.pinned]
    // Pinning again refreshes the record's name but keeps the person's own.
    pinned[existing] = {
      ...plainEntry(entry),
      ...(current.customLabel && { customLabel: current.customLabel }),
    }
    return { ...state, pinned }
  }
  if (state.pinned.length >= NAV_MEMORY_PINNED_MAX) return state
  return { ...state, pinned: [...state.pinned, plainEntry(entry)] }
}

function withoutPin(state: NavMemoryState, href: string): NavMemoryState {
  if (!state.pinned.some((item) => item.href === href)) return state
  return { ...state, pinned: state.pinned.filter((item) => item.href !== href) }
}

/** Puts an unpinned entry back where it was, for Undo. */
function withPinAt(
  state: NavMemoryState,
  entry: NavMemoryEntry,
  index: number
): NavMemoryState {
  if (state.pinned.some((item) => item.href === entry.href)) return state
  if (state.pinned.length >= NAV_MEMORY_PINNED_MAX) return state
  const pinned = [...state.pinned]
  pinned.splice(Math.max(0, Math.min(index, pinned.length)), 0, { ...entry })
  return { ...state, pinned }
}

/**
 * Reorders some of the pins: the given hrefs, in their new order, fill the
 * places those pins held, so pins a panel does not show keep theirs. One
 * shared order serves Home and every section panel.
 */
function withPinOrder(
  state: NavMemoryState,
  hrefs: readonly string[]
): NavMemoryState {
  const moving = new Set(hrefs)
  const byHref = new Map(state.pinned.map((entry) => [entry.href, entry]))
  const ordered = hrefs
    .filter((href, index) => hrefs.indexOf(href) === index)
    .map((href) => byHref.get(href))
    .filter((entry): entry is NavMemoryEntry => entry !== undefined)
  if (ordered.length < 2) return state
  const placed = new Set(ordered.map((entry) => entry.href))
  let next = 0
  const pinned = state.pinned.map((entry) => {
    if (!moving.has(entry.href) || !placed.has(entry.href)) return entry
    return ordered[next++] ?? entry
  })
  if (pinned.every((entry, index) => entry === state.pinned[index]))
    return state
  return { ...state, pinned }
}

function withPinLabel(
  state: NavMemoryState,
  href: string,
  label: string | null
): NavMemoryState {
  const index = state.pinned.findIndex((item) => item.href === href)
  if (index < 0) return state
  const current = state.pinned[index]!
  if (current.kind === "page") return state
  const own = cleanLabel(label)
  const next =
    own && own !== current.label
      ? { ...plainEntry(current), customLabel: own }
      : plainEntry(current)
  if (next.customLabel === current.customLabel) return state
  const pinned = [...state.pinned]
  pinned[index] = next
  return { ...state, pinned }
}

function withVisit(
  state: NavMemoryState,
  entry: NavMemoryEntry
): NavMemoryState {
  const recent = [
    plainEntry(entry),
    ...state.recent.filter((item) => item.href !== entry.href),
  ].slice(0, NAV_MEMORY_RECENT_MAX)
  // A visit refreshes a pin's record name; its own name stays.
  const pinned = state.pinned.map((item) =>
    item.href === entry.href && !sameEntry(item, entry)
      ? { ...item, label: entry.label, kind: entry.kind }
      : item
  )
  return { ...state, pinned, recent }
}

function withoutRecent(state: NavMemoryState, href: string): NavMemoryState {
  if (!state.recent.some((item) => item.href === href)) return state
  return { ...state, recent: state.recent.filter((item) => item.href !== href) }
}

/** Brings cleared entries back after any opened since, for Undo. */
function withRecentRestored(
  state: NavMemoryState,
  entries: readonly NavMemoryEntry[]
): NavMemoryState {
  const seen = new Set(state.recent.map((item) => item.href))
  const recent = [
    ...state.recent,
    ...entries.filter((item) => !seen.has(item.href)).map(plainEntry),
  ].slice(0, NAV_MEMORY_RECENT_MAX)
  if (recent.length === state.recent.length) return state
  return { ...state, recent }
}

function withSellHidden(
  state: NavMemoryState,
  id: string,
  hidden: boolean
): NavMemoryState {
  const has = state.hiddenSell.includes(id)
  if (has === hidden) return state
  if (hidden && state.hiddenSell.length >= NAV_MEMORY_HIDDEN_MAX) return state
  return {
    ...state,
    hiddenSell: hidden
      ? [...state.hiddenSell, id]
      : state.hiddenSell.filter((item) => item !== id),
  }
}

function withRowHidden(
  state: NavMemoryState,
  id: string,
  hidden: boolean
): NavMemoryState {
  const has = state.hiddenRows.includes(id)
  if (has === hidden) return state
  if (hidden && state.hiddenRows.length >= NAV_MEMORY_HIDDEN_ROWS_MAX)
    return state
  return {
    ...state,
    hiddenRows: hidden
      ? [...state.hiddenRows, id]
      : state.hiddenRows.filter((item) => item !== id),
  }
}

/** Shows everything again and opens every group; pins, Recent and docks stay. */
function withSidebarReset(state: NavMemoryState): NavMemoryState {
  if (
    state.hiddenSell.length === 0 &&
    state.hiddenRows.length === 0 &&
    state.closedGroups.length === 0
  )
    return state
  return { ...state, hiddenSell: [], hiddenRows: [], closedGroups: [] }
}

/**
 * Puts what a reset cleared back, for Undo, keeping anything hidden or
 * folded since (merge-safe, like `withRecentRestored`).
 */
function withSidebarRestored(
  state: NavMemoryState,
  snapshot: SidebarSnapshot
): NavMemoryState {
  const merge = (current: string[], saved: readonly string[], max: number) =>
    sanitizeIds([...current, ...saved], max)
  const hiddenSell = merge(
    state.hiddenSell,
    snapshot.hiddenSell,
    NAV_MEMORY_HIDDEN_MAX
  )
  const hiddenRows = merge(
    state.hiddenRows,
    snapshot.hiddenRows,
    NAV_MEMORY_HIDDEN_ROWS_MAX
  )
  const closedGroups = merge(
    state.closedGroups,
    snapshot.closedGroups,
    GROUPS_MAX
  )
  if (
    hiddenSell.length === state.hiddenSell.length &&
    hiddenRows.length === state.hiddenRows.length &&
    closedGroups.length === state.closedGroups.length
  )
    return state
  return { ...state, hiddenSell, hiddenRows, closedGroups }
}

function withGroupOpen(
  state: NavMemoryState,
  id: string,
  open: boolean
): NavMemoryState {
  const closed = state.closedGroups.includes(id)
  if (closed === !open) return state
  if (!open && state.closedGroups.length >= GROUPS_MAX) return state
  return {
    ...state,
    closedGroups: open
      ? state.closedGroups.filter((item) => item !== id)
      : [...state.closedGroups, id],
  }
}

function withDockLayout(
  state: NavMemoryState,
  section: string,
  layout: DockLayout | null
): NavMemoryState {
  const dock = { ...state.dock }
  if (layout) {
    dock[section] = {
      order: sanitizeIds(layout.order, DOCK_IDS_MAX),
      hidden: sanitizeIds(layout.hidden, DOCK_IDS_MAX),
    }
  } else {
    if (!(section in dock)) return state
    delete dock[section]
  }
  return { ...state, dock }
}

/** The storage scope for the signed-in user and current shop, or null. */
function useNavMemoryScope(): string | null {
  // Optional: the command palette also mounts outside the signed-in shell.
  const user = useOptionalAuthUser()
  if (!user) return null
  return storageKey(user.id, user.current_business?.business_id)
}

export function useNavMemory(): {
  /** Pinned pages and records in the person's order, at most 12. */
  pinned: NavMemoryEntry[]
  /** Recently opened records, newest first, at most 8, unique by href. */
  recent: NavMemoryEntry[]
  isPinned: (href: string) => boolean
  /** Pins at the end; says "full" when there is no room, so callers can tell. */
  pin: (entry: NavMemoryEntry) => PinResult
  unpin: (href: string) => void
  /** Puts an unpinned entry back at its old place (Undo). */
  /** False when Pinned filled up meanwhile and the pin could not return. */
  restorePin: (entry: NavMemoryEntry, index: number) => boolean
  /** Reorders the given pins among the places they hold. */
  orderPins: (hrefs: readonly string[]) => void
  /** Names a pinned record for this person; null or blank restores its name. */
  renamePin: (href: string, label: string | null) => void
  /** Moves the entry to the front of Recent and refreshes a matching pin's label. */
  recordVisit: (entry: NavMemoryEntry) => void
  /** Empties Recent and returns what it held, for Undo. */
  clearRecent: () => NavMemoryEntry[]
  restoreRecent: (entries: readonly NavMemoryEntry[]) => void
  /** Drops one entry from Recent, such as a record the shop no longer has. */
  forgetRecent: (href: string) => void
  /** Sell section ids this person hid from Home's Sell group and the Sell page's tabs. */
  hiddenSell: string[]
  /** False when a full list refused the change (nothing was hidden). */
  setSellHidden: (id: string, hidden: boolean) => boolean
  /** Other panel rows this person hid: `page:<path>` and `group:<id>`. */
  hiddenRows: string[]
  isRowHidden: (id: string) => boolean
  /** False when a full list refused the change (nothing was hidden). */
  setRowHidden: (id: string, hidden: boolean) => boolean
  /**
   * Shows every hidden row and Sell section and opens every folded group,
   * and returns what it cleared (pins, Recent and docks stay).
   */
  resetSidebar: () => SidebarSnapshot
  /** Puts what `resetSidebar` cleared back (Undo). */
  restoreSidebar: (snapshot: SidebarSnapshot) => void
  /** Whether a folding group is open; every group starts open. */
  isGroupOpen: (id: string) => boolean
  setGroupOpen: (id: string, open: boolean) => void
  /** This person's arrangement of a phone dock, or null for the default. */
  dockLayout: (section: string) => DockLayout | null
  setDockLayout: (section: string, layout: DockLayout | null) => void
} {
  const scope = useNavMemoryScope()
  const getSnapshot = useCallback(
    () => (scope ? readState(scope) : EMPTY_STATE),
    [scope]
  )
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const { pinned, recent, hiddenSell, hiddenRows, closedGroups, dock } = state

  const isPinned = useCallback(
    (href: string) => pinned.some((item) => item.href === href),
    [pinned]
  )
  const pin = useCallback(
    (entry: NavMemoryEntry): PinResult => {
      if (!scope) return "unavailable"
      const current = readState(scope)
      if (current.pinned.some((item) => item.href === entry.href)) {
        writeState(scope, withPin(current, entry))
        return "exists"
      }
      if (current.pinned.length >= NAV_MEMORY_PINNED_MAX) return "full"
      writeState(scope, withPin(current, entry))
      return "added"
    },
    [scope]
  )
  const unpin = useCallback(
    (href: string) => {
      if (!scope) return
      updateState(scope, (current) => withoutPin(current, href))
    },
    [scope]
  )
  const restorePin = useCallback(
    (entry: NavMemoryEntry, index: number): boolean => {
      if (!scope) return false
      const current = readState(scope)
      const next = withPinAt(current, entry, index)
      writeState(scope, next)
      return next.pinned.some((item) => item.href === entry.href)
    },
    [scope]
  )
  const orderPins = useCallback(
    (hrefs: readonly string[]) => {
      if (!scope) return
      updateState(scope, (current) => withPinOrder(current, hrefs))
    },
    [scope]
  )
  const renamePin = useCallback(
    (href: string, label: string | null) => {
      if (!scope) return
      updateState(scope, (current) => withPinLabel(current, href, label))
    },
    [scope]
  )
  const recordVisit = useCallback(
    (entry: NavMemoryEntry) => {
      if (!scope) return
      updateState(scope, (current) => withVisit(current, entry))
    },
    [scope]
  )
  const clearRecent = useCallback((): NavMemoryEntry[] => {
    if (!scope) return []
    const current = readState(scope)
    if (current.recent.length > 0) writeState(scope, { ...current, recent: [] })
    return current.recent
  }, [scope])
  const restoreRecent = useCallback(
    (entries: readonly NavMemoryEntry[]) => {
      if (!scope) return
      updateState(scope, (current) => withRecentRestored(current, entries))
    },
    [scope]
  )
  const forgetRecent = useCallback(
    (href: string) => {
      if (!scope) return
      updateState(scope, (current) => withoutRecent(current, href))
    },
    [scope]
  )

  const setSellHidden = useCallback(
    (id: string, hidden: boolean): boolean => {
      if (!scope) return false
      const next = withSellHidden(readState(scope), id, hidden)
      writeState(scope, next)
      return next.hiddenSell.includes(id) === hidden
    },
    [scope]
  )
  const isRowHidden = useCallback(
    (id: string) => hiddenRows.includes(id),
    [hiddenRows]
  )
  const setRowHidden = useCallback(
    (id: string, hidden: boolean): boolean => {
      if (!scope) return false
      const next = withRowHidden(readState(scope), id, hidden)
      writeState(scope, next)
      return next.hiddenRows.includes(id) === hidden
    },
    [scope]
  )
  const resetSidebar = useCallback((): SidebarSnapshot => {
    if (!scope) return { hiddenSell: [], hiddenRows: [], closedGroups: [] }
    const current = readState(scope)
    writeState(scope, withSidebarReset(current))
    return {
      hiddenSell: current.hiddenSell,
      hiddenRows: current.hiddenRows,
      closedGroups: current.closedGroups,
    }
  }, [scope])
  const restoreSidebar = useCallback(
    (snapshot: SidebarSnapshot) => {
      if (!scope) return
      updateState(scope, (current) => withSidebarRestored(current, snapshot))
    },
    [scope]
  )
  const isGroupOpen = useCallback(
    (id: string) => !closedGroups.includes(id),
    [closedGroups]
  )
  const setGroupOpen = useCallback(
    (id: string, open: boolean) => {
      if (!scope) return
      updateState(scope, (current) => withGroupOpen(current, id, open))
    },
    [scope]
  )
  const dockLayout = useCallback(
    (section: string): DockLayout | null => dock[section] ?? null,
    [dock]
  )
  const setDockLayout = useCallback(
    (section: string, layout: DockLayout | null) => {
      if (!scope) return
      updateState(scope, (current) => withDockLayout(current, section, layout))
    },
    [scope]
  )

  return useMemo(
    () => ({
      pinned,
      recent,
      isPinned,
      pin,
      unpin,
      restorePin,
      orderPins,
      renamePin,
      recordVisit,
      clearRecent,
      restoreRecent,
      forgetRecent,
      hiddenSell,
      setSellHidden,
      hiddenRows,
      isRowHidden,
      setRowHidden,
      resetSidebar,
      restoreSidebar,
      isGroupOpen,
      setGroupOpen,
      dockLayout,
      setDockLayout,
    }),
    [
      pinned,
      recent,
      isPinned,
      pin,
      unpin,
      restorePin,
      orderPins,
      renamePin,
      recordVisit,
      clearRecent,
      restoreRecent,
      forgetRecent,
      hiddenSell,
      setSellHidden,
      hiddenRows,
      isRowHidden,
      setRowHidden,
      resetSidebar,
      restoreSidebar,
      isGroupOpen,
      setGroupOpen,
      dockLayout,
      setDockLayout,
    ]
  )
}

/**
 * What "Pin this page" in Search & actions would pin: the open record (a
 * customer, invoice, device…) over the page under it, else the page itself.
 * Record surfaces register through `useRecordRecent`; the shell registers
 * the current sidebar page. The latest registration of the highest rank
 * wins, and each one leaves when its surface closes.
 */
type PinTarget = { id: number; rank: number; entry: NavMemoryEntry }
let pinTargets: PinTarget[] = []
let nextPinTargetId = 1
const pinTargetListeners = new Set<() => void>()

function currentPinTarget(): NavMemoryEntry | null {
  let best: PinTarget | null = null
  for (const target of pinTargets) {
    if (!best || target.rank >= best.rank) best = target
  }
  return best?.entry ?? null
}

function subscribePinTarget(listener: () => void): () => void {
  pinTargetListeners.add(listener)
  return () => pinTargetListeners.delete(listener)
}

function setPinTargets(next: PinTarget[]): void {
  pinTargets = next
  for (const listener of pinTargetListeners) listener()
}

export const PIN_TARGET_PAGE = 0
export const PIN_TARGET_RECORD = 1

/** Offers this page or record to "Pin this page" while it is on screen. */
export function usePinTarget(entry: NavMemoryEntry | null, rank: number): void {
  const href = entry?.href ?? null
  const label = entry?.label ?? null
  const kind = entry?.kind ?? null
  useEffect(() => {
    if (!href || !label || !kind) return
    const id = nextPinTargetId++
    setPinTargets([...pinTargets, { id, rank, entry: { href, label, kind } }])
    return () => setPinTargets(pinTargets.filter((target) => target.id !== id))
  }, [href, label, kind, rank])
}

export function useCurrentPinTarget(): NavMemoryEntry | null {
  return useSyncExternalStore(subscribePinTarget, currentPinTarget, () => null)
}

/**
 * Records an opened record in Recent once its details are known. Pass null
 * until the record has loaded; the visit is recorded once per href (and again
 * only if its label or kind changes, which refreshes the stored label). The
 * record is also what "Pin this page" pins while it is open.
 */
export function useRecordRecent(entry: NavMemoryEntry | null): void {
  const { recordVisit } = useNavMemory()
  const href = entry?.href ?? null
  const label = entry?.label ?? null
  const kind = entry?.kind ?? null
  useEffect(() => {
    if (!href || !label || !kind) return
    recordVisit({ href, label, kind })
  }, [href, label, kind, recordVisit])
  usePinTarget(entry, PIN_TARGET_RECORD)
}

import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react"

import { useAuth } from "@/lib/auth"

/**
 * Browser-only memory for the sidebar's Pinned and Recent lists.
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

export type NavMemoryEntry = {
  /** Full app path including search, e.g. `/customers?customer=abc`. */
  href: string
  label: string
  kind: NavMemoryKind
}

type NavMemoryState = {
  pinned: NavMemoryEntry[]
  recent: NavMemoryEntry[]
}

export const NAV_MEMORY_PINNED_MAX = 12
export const NAV_MEMORY_RECENT_MAX = 8

const STORAGE_PREFIX = "kawave.nav-memory"
const KINDS: ReadonlySet<string> = new Set<NavMemoryKind>([
  "page",
  "customer",
  "supplier",
  "invoice",
  "quote",
  "item",
  "device",
])

const EMPTY_STATE: NavMemoryState = Object.freeze({
  pinned: [] as NavMemoryEntry[],
  recent: [] as NavMemoryEntry[],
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

function sanitizeEntry(value: unknown): NavMemoryEntry | null {
  if (!value || typeof value !== "object") return null
  const { href, label, kind } = value as Record<string, unknown>
  if (typeof href !== "string" || !href.startsWith("/")) return null
  if (typeof label !== "string" || label.trim() === "") return null
  if (typeof kind !== "string" || !KINDS.has(kind)) return null
  return { href: currentHref(href, kind), label, kind: kind as NavMemoryKind }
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

function sanitizeList(value: unknown, max: number): NavMemoryEntry[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const entries: NavMemoryEntry[] = []
  for (const item of value) {
    const entry = sanitizeEntry(item)
    if (!entry || seen.has(entry.href)) continue
    seen.add(entry.href)
    entries.push(entry)
    if (entries.length === max) break
  }
  return entries
}

function parseState(raw: string | null): NavMemoryState {
  if (!raw) return EMPTY_STATE
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return EMPTY_STATE
    const { pinned, recent } = parsed as Record<string, unknown>
    return {
      pinned: sanitizeList(pinned, NAV_MEMORY_PINNED_MAX),
      recent: sanitizeList(recent, NAV_MEMORY_RECENT_MAX),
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

function withPin(state: NavMemoryState, entry: NavMemoryEntry): NavMemoryState {
  const existing = state.pinned.findIndex((item) => item.href === entry.href)
  if (existing >= 0) {
    if (sameEntry(state.pinned[existing]!, entry)) return state
    const pinned = [...state.pinned]
    pinned[existing] = { ...entry }
    return { ...state, pinned }
  }
  if (state.pinned.length >= NAV_MEMORY_PINNED_MAX) return state
  return { ...state, pinned: [...state.pinned, { ...entry }] }
}

function withoutPin(state: NavMemoryState, href: string): NavMemoryState {
  if (!state.pinned.some((item) => item.href === href)) return state
  return { ...state, pinned: state.pinned.filter((item) => item.href !== href) }
}

function withVisit(
  state: NavMemoryState,
  entry: NavMemoryEntry
): NavMemoryState {
  const recent = [
    { ...entry },
    ...state.recent.filter((item) => item.href !== entry.href),
  ].slice(0, NAV_MEMORY_RECENT_MAX)
  const pinned = state.pinned.map((item) =>
    item.href === entry.href && !sameEntry(item, entry)
      ? { ...item, label: entry.label, kind: entry.kind }
      : item
  )
  return { pinned, recent }
}

/** The storage scope for the signed-in user and current shop, or null. */
function useNavMemoryScope(): string | null {
  const auth = useAuth()
  const user = auth?.user ?? null
  if (!user) return null
  return storageKey(user.id, user.current_business?.business_id)
}

export function useNavMemory(): {
  /** Pinned pages and records in pin order, at most 12. */
  pinned: NavMemoryEntry[]
  /** Recently opened records, newest first, at most 8, unique by href. */
  recent: NavMemoryEntry[]
  isPinned: (href: string) => boolean
  pin: (entry: NavMemoryEntry) => void
  unpin: (href: string) => void
  /** Moves the entry to the front of Recent and refreshes a matching pin's label. */
  recordVisit: (entry: NavMemoryEntry) => void
} {
  const scope = useNavMemoryScope()
  const getSnapshot = useCallback(
    () => (scope ? readState(scope) : EMPTY_STATE),
    [scope]
  )
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const pinned = state.pinned
  const recent = state.recent

  const isPinned = useCallback(
    (href: string) => pinned.some((item) => item.href === href),
    [pinned]
  )
  const pin = useCallback(
    (entry: NavMemoryEntry) => {
      if (!scope) return
      updateState(scope, (current) => withPin(current, entry))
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
  const recordVisit = useCallback(
    (entry: NavMemoryEntry) => {
      if (!scope) return
      updateState(scope, (current) => withVisit(current, entry))
    },
    [scope]
  )

  return useMemo(
    () => ({ pinned, recent, isPinned, pin, unpin, recordVisit }),
    [pinned, recent, isPinned, pin, unpin, recordVisit]
  )
}

/**
 * Records an opened record in Recent once its details are known. Pass null
 * until the record has loaded; the visit is recorded once per href (and again
 * only if its label or kind changes, which refreshes the stored label).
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
}

/*
 * The Dashboard's tabs and cards as data (docs/workspaces.md "Dashboard").
 * A dashboard is a named list of cards on a 12-column grid; each card has a
 * kind (what it shows), a width in columns and a height in rows. The list
 * order is the reading order: cards are packed into the grid in that order,
 * each at the first place it fits, so moving a card is moving it in the
 * list and nothing ever overlaps. Every change here is pure; the page keeps
 * the result and saves it with the person's saved views.
 */

import type { MessageKey } from "@/lib/i18n/i18n"

export const GRID_COLUMNS = 12
export const CARD_MIN_WIDTH = 3
export const CARD_MAX_WIDTH = GRID_COLUMNS
export const CARD_MIN_HEIGHT = 2
export const CARD_MAX_HEIGHT = 6
/** The saved views' limit on one set: one dashboard per view. */
export const DASHBOARD_MAX_COUNT = 30
/** Enough for any real page, and well under the saved views' size limit. */
export const DASHBOARD_MAX_CARDS = 40
export const DASHBOARD_NAME_MAX_CHARS = 60
const ID_MAX_CHARS = 64

export const CARD_KINDS = [
  "sales_today",
  "collected_month",
  "owed",
  "overdue",
  "stock_value",
  "open_quotes",
  "devices_in_stock",
  "sales_collected",
  "payment_mix",
  "sales_by_hour",
  "top_items",
  "sales_by_staff",
  "owed_by_age",
  "overdue_invoices",
  "running_low",
  "recent_activity",
] as const

export type DashboardCardKind = (typeof CARD_KINDS)[number]

export type DashboardCard = {
  id: string
  kind: DashboardCardKind
  /** Width in grid columns, 3–12. */
  w: number
  /** Height in grid rows, 2–6. */
  h: number
  /** Column (0-based), set by packing. */
  x: number
  /** Row (0-based), set by packing. */
  y: number
  /** The card's own period choice, such as "12m" or "7d". */
  period?: string
}

export type Dashboard = {
  id: string
  name: string
  layout: "dashboard"
  cards: DashboardCard[]
}

/** The sizes the card bar offers, as width × height. */
export const CARD_SIZES: readonly { w: number; h: number }[] = [
  { w: 3, h: 2 },
  { w: 4, h: 4 },
  { w: 6, h: 4 },
  { w: 8, h: 4 },
  { w: 12, h: 4 },
  { w: 4, h: 6 },
  { w: 6, h: 6 },
  { w: 12, h: 2 },
]

/** A size's identity, for choosing it from a menu. */
export function sizeId(card: { w: number; h: number }) {
  return `${card.w}x${card.h}`
}

/** The plain name of each size the bar offers (width in columns by height in rows). */
const SIZE_NAMES: Record<string, MessageKey> = {
  "3x2": "dashboard.size.small",
  "4x4": "dashboard.size.medium",
  "6x4": "dashboard.size.half",
  "8x4": "dashboard.size.wide",
  "12x4": "dashboard.size.full",
  "4x6": "dashboard.size.tall",
  "6x6": "dashboard.size.large",
  "12x2": "dashboard.size.fullShort",
}

/** A size's plain name; a size dragged to between two presets is Custom. */
export function sizeName(card: { w: number; h: number }): MessageKey {
  return SIZE_NAMES[sizeId(card)] ?? "dashboard.size.custom"
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, Math.round(value)))
}

/**
 * Places each card, in list order, at the first free place it fits: the
 * top row first, then from the start of the row. Returns new cards.
 */
export function packCards(cards: readonly DashboardCard[]): DashboardCard[] {
  const taken: boolean[][] = []
  const free = (x: number, y: number, w: number, h: number) => {
    for (let row = y; row < y + h; row++)
      for (let column = x; column < x + w; column++)
        if (taken[row]?.[column]) return false
    return true
  }
  const take = (x: number, y: number, w: number, h: number) => {
    for (let row = y; row < y + h; row++) {
      taken[row] ??= []
      for (let column = x; column < x + w; column++) taken[row]![column] = true
    }
  }
  return cards.map((card) => {
    const w = clamp(card.w, CARD_MIN_WIDTH, CARD_MAX_WIDTH)
    const h = clamp(card.h, CARD_MIN_HEIGHT, CARD_MAX_HEIGHT)
    for (let y = 0; ; y++) {
      for (let x = 0; x + w <= GRID_COLUMNS; x++) {
        if (free(x, y, w, h)) {
          take(x, y, w, h)
          return { ...card, w, h, x, y }
        }
      }
    }
  })
}

/** How many grid rows the packed cards fill. */
export function gridRows(cards: readonly DashboardCard[]) {
  return cards.reduce((rows, card) => Math.max(rows, card.y + card.h), 0)
}

let counter = 0
/** A new id, unique within this page and short enough to save. */
export function newId(prefix: string) {
  counter += 1
  const random = Math.random().toString(36).slice(2, 8)
  return `${prefix}-${Date.now().toString(36)}${counter.toString(36)}${random}`
}

function withCards(dashboard: Dashboard, cards: DashboardCard[]): Dashboard {
  return { ...dashboard, cards: packCards(cards) }
}

export function addCard(
  dashboard: Dashboard,
  kind: DashboardCardKind,
  size: { w: number; h: number }
): Dashboard {
  if (dashboard.cards.length >= DASHBOARD_MAX_CARDS) return dashboard
  return withCards(dashboard, [
    ...dashboard.cards,
    { id: newId("card"), kind, w: size.w, h: size.h, x: 0, y: 0 },
  ])
}

export function removeCard(dashboard: Dashboard, id: string): Dashboard {
  return withCards(
    dashboard,
    dashboard.cards.filter((card) => card.id !== id)
  )
}

/** A copy of a card, right after it. */
export function duplicateCard(dashboard: Dashboard, id: string): Dashboard {
  const index = dashboard.cards.findIndex((card) => card.id === id)
  if (index < 0 || dashboard.cards.length >= DASHBOARD_MAX_CARDS)
    return dashboard
  const copy = { ...dashboard.cards[index]!, id: newId("card") }
  const cards = [...dashboard.cards]
  cards.splice(index + 1, 0, copy)
  return withCards(dashboard, cards)
}

export function resizeCard(
  dashboard: Dashboard,
  id: string,
  size: { w: number; h: number }
): Dashboard {
  return withCards(
    dashboard,
    dashboard.cards.map((card) =>
      card.id === id
        ? {
            ...card,
            w: clamp(size.w, CARD_MIN_WIDTH, CARD_MAX_WIDTH),
            h: clamp(size.h, CARD_MIN_HEIGHT, CARD_MAX_HEIGHT),
          }
        : card
    )
  )
}

/** Moves a card to `index` in the reading order (clamped to the list). */
export function moveCard(
  dashboard: Dashboard,
  id: string,
  index: number
): Dashboard {
  const from = dashboard.cards.findIndex((card) => card.id === id)
  if (from < 0) return dashboard
  const to = clamp(index, 0, dashboard.cards.length - 1)
  if (to === from) return dashboard
  const cards = [...dashboard.cards]
  const [card] = cards.splice(from, 1)
  cards.splice(to, 0, card!)
  return withCards(dashboard, cards)
}

export function setCardPeriod(
  dashboard: Dashboard,
  id: string,
  period: string
): Dashboard {
  return {
    ...dashboard,
    cards: dashboard.cards.map((card) =>
      card.id === id ? { ...card, period } : card
    ),
  }
}

export function clipDashboardName(name: string) {
  return Array.from(name.trim()).slice(0, DASHBOARD_NAME_MAX_CHARS).join("")
}

/* ---- Reading saved dashboards ------------------------------------------ */

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function isText(value: unknown): value is string {
  return typeof value === "string"
}

function readCard(value: unknown): DashboardCard | null {
  if (!isPlainObject(value)) return null
  const { id, kind } = value
  if (!isText(id) || !id || Array.from(id).length > ID_MAX_CHARS) return null
  if (!CARD_KINDS.includes(kind as DashboardCardKind)) return null
  const number = (raw: unknown, fallback: number) =>
    typeof raw === "number" && Number.isFinite(raw) ? raw : fallback
  const card: DashboardCard = {
    id,
    kind: kind as DashboardCardKind,
    w: clamp(number(value.w, 3), CARD_MIN_WIDTH, CARD_MAX_WIDTH),
    h: clamp(number(value.h, 2), CARD_MIN_HEIGHT, CARD_MAX_HEIGHT),
    x: clamp(number(value.x, 0), 0, GRID_COLUMNS - 1),
    y: Math.max(0, Math.round(number(value.y, 0))),
  }
  if (isText(value.period) && value.period.length <= 8)
    card.period = value.period
  return card
}

/**
 * One saved dashboard, every part checked: a card that does not read is
 * left out and the rest kept, in their saved reading order (top to bottom,
 * then start to end), packed again so nothing overlaps.
 */
export function readDashboard(value: unknown): Dashboard | null {
  if (!isPlainObject(value)) return null
  const { id, name } = value
  if (!isText(id) || !id || Array.from(id).length > ID_MAX_CHARS) return null
  if (value.layout !== "dashboard") return null
  const seen = new Set<string>()
  const cards: DashboardCard[] = []
  for (const item of Array.isArray(value.cards) ? value.cards : []) {
    const card = readCard(item)
    if (!card || seen.has(card.id)) continue
    seen.add(card.id)
    cards.push(card)
    if (cards.length >= DASHBOARD_MAX_CARDS) break
  }
  cards.sort((a, b) => a.y - b.y || a.x - b.x)
  return {
    id,
    name: (isText(name) && clipDashboardName(name)) || "Untitled dashboard",
    layout: "dashboard",
    cards: packCards(cards),
  }
}

/** A saved set of dashboards, or null when nothing in it reads. */
export function readDashboards(value: unknown): Dashboard[] | null {
  if (!Array.isArray(value)) return null
  const seen = new Set<string>()
  const dashboards: Dashboard[] = []
  for (const item of value) {
    const dashboard = readDashboard(item)
    if (!dashboard || seen.has(dashboard.id)) continue
    seen.add(dashboard.id)
    dashboards.push(dashboard)
    if (dashboards.length >= DASHBOARD_MAX_COUNT) break
  }
  return dashboards.length ? dashboards : null
}

/* ---- The dashboards a shop starts with --------------------------------- */

type Seed = [DashboardCardKind, number, number, string?]

function seed(id: string, name: string, cards: readonly Seed[]): Dashboard {
  return {
    id,
    name,
    layout: "dashboard",
    cards: packCards(
      cards.map(([kind, w, h, period], index) => ({
        id: `${id}-${index + 1}`,
        kind,
        w,
        h,
        x: 0,
        y: 0,
        ...(period ? { period } : {}),
      }))
    ),
  }
}

/** Overview, Sales, Stock and Money, as the owner approved them. */
export function defaultDashboards(): Dashboard[] {
  return [
    seed("overview", "Overview", [
      ["sales_today", 3, 2],
      ["collected_month", 3, 2],
      ["owed", 3, 2],
      ["stock_value", 3, 2],
      ["sales_collected", 8, 4],
      ["payment_mix", 4, 4],
      ["top_items", 6, 4],
      ["sales_by_hour", 6, 4],
      ["owed_by_age", 12, 2],
      ["overdue_invoices", 4, 6],
      ["running_low", 4, 6],
      ["recent_activity", 4, 6],
    ]),
    seed("sales", "Sales", [
      ["sales_today", 3, 2],
      ["collected_month", 3, 2],
      ["open_quotes", 3, 2],
      ["overdue", 3, 2],
      ["sales_collected", 8, 4],
      ["payment_mix", 4, 4],
      ["top_items", 6, 4],
      ["sales_by_staff", 6, 4],
      ["sales_by_hour", 12, 4],
    ]),
    seed("stock", "Stock", [
      ["stock_value", 3, 2],
      ["devices_in_stock", 3, 2],
      ["sales_today", 3, 2],
      ["open_quotes", 3, 2],
      ["running_low", 6, 6],
      ["top_items", 6, 4],
    ]),
    seed("money", "Money", [
      ["collected_month", 3, 2],
      ["owed", 3, 2],
      ["overdue", 3, 2],
      ["sales_today", 3, 2],
      ["sales_collected", 8, 4],
      ["payment_mix", 4, 4],
      ["owed_by_age", 12, 2],
      ["overdue_invoices", 6, 6],
      ["recent_activity", 6, 6],
    ]),
  ]
}

/** Leaves out the cards this person may not see, and packs the rest. */
export function visibleDashboard(
  dashboard: Dashboard,
  allowed: (kind: DashboardCardKind) => boolean
): Dashboard {
  const cards = dashboard.cards.filter((card) => allowed(card.kind))
  return cards.length === dashboard.cards.length
    ? dashboard
    : { ...dashboard, cards: packCards(cards) }
}

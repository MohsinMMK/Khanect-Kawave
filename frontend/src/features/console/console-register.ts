/**
 * The Console shops register: its URL search contract (`/console`), views,
 * sort orders, columns and where each shop stands. Defaults (All shops,
 * newest first, any activity, no open sheet) stay out of the URL. The list
 * is not paged, so views, search and sort apply in the browser.
 */
import { HourglassIcon, Store01Icon } from "@hugeicons/core-free-icons"

import type { MessageKey } from "@/lib/i18n/i18n"
import type { StatusTone } from "@/lib/status-tones"
import { optionalSearchChoice, optionalSearchText } from "@/lib/route-search"

import { isWaitingForApproval, type ConsoleShop } from "./console-api"

/** Every view; `all` is the default and stays out of the URL. */
const CONSOLE_VIEWS = [
  "all",
  "waiting",
  "approved",
  "setup",
  "stalled",
  "declined",
  "suspended",
  "failed",
] as const
export type ConsoleView = (typeof CONSOLE_VIEWS)[number]
const CONSOLE_URL_VIEWS = CONSOLE_VIEWS.filter(
  (view): view is Exclude<ConsoleView, "all"> => view !== "all"
)

/**
 * The Console's sidebar pages and the views each one switches between with
 * chips. The first view is where the page opens: Approvals opens on the
 * shops waiting for the owner, Shops on every shop.
 */
export const CONSOLE_SECTIONS = {
  approvals: ["waiting", "setup", "stalled", "declined"],
  shops: ["all", "approved", "suspended", "failed"],
} as const satisfies Record<string, readonly ConsoleView[]>
export type ConsoleSection = keyof typeof CONSOLE_SECTIONS

/** Each sidebar page's name, also its page title. */
export const CONSOLE_SECTION_LABEL_KEYS = {
  approvals: "console.nav.approvals",
  shops: "console.nav.shops",
} as const satisfies Record<ConsoleSection, MessageKey>

export const CONSOLE_SECTION_ICONS = {
  approvals: HourglassIcon,
  shops: Store01Icon,
} as const satisfies Record<ConsoleSection, unknown>

/** The sidebar page a view belongs to. */
export function consoleSection(view: ConsoleView): ConsoleSection {
  return (CONSOLE_SECTIONS.approvals as readonly ConsoleView[]).includes(view)
    ? "approvals"
    : "shops"
}

/** The URL search that opens a view (All shops is the bare `/console`). */
export function consoleViewSearch(view: ConsoleView): ConsoleSearch {
  return view === "all" ? {} : { view }
}

const CONSOLE_SORT_KEYS = ["created", "name", "active"] as const
export type ConsoleSortKey = (typeof CONSOLE_SORT_KEYS)[number]
export type ConsoleSort = `${ConsoleSortKey}_${"asc" | "desc"}`
const CONSOLE_SORTS: readonly ConsoleSort[] = CONSOLE_SORT_KEYS.flatMap(
  (key) => [`${key}_asc`, `${key}_desc`] as const
)
/** Newest shops first, kept out of the URL. */
export const DEFAULT_CONSOLE_SORT: ConsoleSort = "created_desc"

/** Has anyone from the shop opened it yet. */
export const CONSOLE_ACTIVITIES = ["opened", "never"] as const
export type ConsoleActivity = (typeof CONSOLE_ACTIVITIES)[number]

export type ConsoleSearch = {
  view?: Exclude<ConsoleView, "all">
  q?: string
  sort?: ConsoleSort
  activity?: ConsoleActivity
  /** Shows this shop in the record sheet. */
  shop?: string
}

export function validateConsoleSearch(
  search: Record<string, unknown>
): ConsoleSearch {
  const sort = optionalSearchChoice(search.sort, CONSOLE_SORTS)
  return {
    view: optionalSearchChoice(search.view, CONSOLE_URL_VIEWS),
    q: optionalSearchText(search.q),
    sort: sort === DEFAULT_CONSOLE_SORT ? undefined : sort,
    activity: optionalSearchChoice(search.activity, CONSOLE_ACTIVITIES),
    shop: optionalSearchText(search.shop),
  }
}

export function consoleSort(search: ConsoleSearch): {
  key: ConsoleSortKey
  direction: "asc" | "desc"
} {
  const [key, direction] = (search.sort ?? DEFAULT_CONSOLE_SORT).split("_") as [
    ConsoleSortKey,
    "asc" | "desc",
  ]
  return { key, direction }
}

/** Names read A to Z first; dates start newest first. */
export function initialConsoleDirection(key: ConsoleSortKey): "asc" | "desc" {
  return key === "name" ? "asc" : "desc"
}

/** Every List column, in its default order. */
export const CONSOLE_COLUMN_IDS = [
  "name",
  "status",
  "owner",
  "email",
  "users",
  "active",
  "created",
  "finished",
] as const
export type ConsoleColumn = (typeof CONSOLE_COLUMN_IDS)[number]
/** The shop's name always shows; every other column may be hidden. */
export type OptionalConsoleColumn = Exclude<ConsoleColumn, "name">
export const OPTIONAL_CONSOLE_COLUMN_IDS = CONSOLE_COLUMN_IDS.filter(
  (id): id is OptionalConsoleColumn => id !== "name"
)

export const CONSOLE_COLUMNS_STORAGE_KEY = "kawave.console.hidden-columns"
export const CONSOLE_COLUMN_ORDER_STORAGE_KEY = "kawave.console.column-order"
export const CONSOLE_ACTIONS_STORAGE_KEY = "kawave.console.shop-actions"
export const CONSOLE_LAYOUT_STORAGE_KEY = "kawave.console.shop-layout"

/**
 * Where a shop stands, as one word: a failed or suspended shop says so
 * first, then a declined one, a shop waiting for approval, one still
 * setting up, and an approved one.
 */
type ShopStanding =
  | "failed"
  | "suspended"
  | "declined"
  | "waiting"
  | "setup"
  | "approved"

export function shopStanding(shop: ConsoleShop): ShopStanding {
  if (shop.status === "failed") return "failed"
  if (shop.suspended_at) return "suspended"
  if (shop.access_status === "declined") return "declined"
  if (isWaitingForApproval(shop)) return "waiting"
  if (shop.status === "provisioning" || !shop.setup_finished) return "setup"
  return shop.access_status === "approved" ? "approved" : "setup"
}

export const STANDING_TONE: Record<ShopStanding, StatusTone> = {
  failed: "destructive",
  suspended: "destructive",
  declined: "muted",
  waiting: "warning",
  setup: "muted",
  approved: "success",
}

export const STANDING_KEY = {
  failed: "console.badge.failed",
  suspended: "console.badge.suspended",
  declined: "console.badge.declined",
  waiting: "console.badge.waiting",
  setup: "console.badge.settingUp",
  approved: "console.badge.approved",
} as const satisfies Record<ShopStanding, string>

/** A shop still setting up this long is listed for the owner to remove. */
const STALLED_SETUP_MS = 30 * 24 * 60 * 60 * 1000

/**
 * Does a shop belong in a view. Waiting matches the approval rule exactly;
 * Over 30 days holds the shops still setting up a month after they began.
 */
export function inConsoleView(
  shop: ConsoleShop,
  view: ConsoleView,
  now: number
): boolean {
  if (view === "all") return true
  if (view === "waiting") return isWaitingForApproval(shop)
  if (view === "stalled")
    return (
      shopStanding(shop) === "setup" &&
      now - instant(shop.created_at) >= STALLED_SETUP_MS
    )
  return shopStanding(shop) === view
}

function instant(value: string | null): number {
  const time = value ? Date.parse(value) : Number.NaN
  return Number.isNaN(time) ? 0 : time
}

/** The shops in the chosen order; ties fall back to the name. */
export function sortShops(
  shops: readonly ConsoleShop[],
  key: ConsoleSortKey,
  direction: "asc" | "desc"
): ConsoleShop[] {
  const sign = direction === "asc" ? 1 : -1
  const byName = (a: ConsoleShop, b: ConsoleShop) =>
    a.shop_name.localeCompare(b.shop_name) ||
    a.business_id.localeCompare(b.business_id)
  return [...shops].sort((a, b) => {
    const order =
      key === "name"
        ? byName(a, b)
        : key === "created"
          ? instant(a.created_at) - instant(b.created_at)
          : instant(a.last_seen_at) - instant(b.last_seen_at)
    return order * sign || byName(a, b)
  })
}

/** Shop name, owner name and owner email, ignoring case. */
export function matchesShopSearch(shop: ConsoleShop, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return true
  return [shop.shop_name, shop.owner_name, shop.owner_email].some((value) =>
    value.toLocaleLowerCase().includes(needle)
  )
}

export function matchesShopActivity(
  shop: ConsoleShop,
  activity: ConsoleActivity | undefined
): boolean {
  if (!activity) return true
  return activity === "opened" ? Boolean(shop.last_seen_at) : !shop.last_seen_at
}

/**
 * The Console shops register: where each shop stands and the older views
 * (now the register's saved views, `console-shop-database`), with the URL
 * search contract (`/console`) from `console-route-search`. The search and
 * the open shop are the URL's; the list is not paged, so views, search and
 * sort apply in the browser.
 */
import { HourglassIcon, Store01Icon } from "@hugeicons/core-free-icons"

import type { MessageKey } from "@/lib/i18n/i18n"
import type { StatusTone } from "@/lib/status-tones"

import { isWaitingForApproval, type ConsoleShop } from "./console-api"
import type { ConsoleSearch, ConsoleView } from "./console-route-search"

export {
  CONSOLE_ACTIVITIES,
  DEFAULT_CONSOLE_SORT,
  validateConsoleSearch,
  type ConsoleActivity,
  type ConsoleSearch,
  type ConsoleSort,
  type ConsoleSortKey,
  type ConsoleView,
} from "./console-route-search"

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

/**
 * The URL search that opens a view: the register opens the saved view that
 * matches (All shops for `all`) and takes `view` out of the URL again.
 */
export function consoleViewSearch(view: ConsoleView): ConsoleSearch {
  return { view }
}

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

/** Shop name, owner name and owner email, ignoring case. */
export function matchesShopSearch(shop: ConsoleShop, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return true
  return [shop.shop_name, shop.owner_name, shop.owner_email].some((value) =>
    value.toLocaleLowerCase().includes(needle)
  )
}

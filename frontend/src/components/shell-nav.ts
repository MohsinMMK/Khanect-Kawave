import { type MouseEvent } from "react"
import {
  Analytics01Icon,
  Calendar03Icon,
  CardExchange01Icon,
  DeliveryReturn01Icon,
  GridViewIcon,
  Home01Icon,
  ChefHatIcon,
  FileDollarIcon,
  Invoice01Icon,
  ListViewIcon,
  Money01Icon,
  Package01Icon,
  PackageReceive01Icon,
  Settings01Icon,
  Settings02Icon,
  Shield01Icon,
  SparklesIcon,
  ShoppingBag01Icon,
  ShoppingCart01Icon,
  SmartPhone01Icon,
  Tag01Icon,
  Wallet01Icon,
  Task01Icon,
  UserGroupIcon,
  UserIcon,
  DeliveryTruck01Icon,
  DashboardCircleIcon,
  Restaurant01Icon,
  BedDoubleIcon,
  CleaningBucketIcon,
} from "@hugeicons/core-free-icons"
import { type MoneyActionId } from "@/features/money/money-model"
import { type MessageKey, type Translate } from "@/lib/i18n/i18n"
import { type NavMemoryEntry } from "@/components/nav-memory"
import { pinLabel } from "@/components/nav-pin-actions"
import { onlyPage, onlyPageAllows } from "@/lib/jobs"
import { ALL_ROLES, BOOKS_ROLES, canRole } from "@/lib/roles"
import type { Job, RetailCapabilities, Role } from "@/lib/types"

type AppPath =
  | "/"
  | "/dashboard"
  | "/agents"
  | "/calendar"
  | "/sell"
  | "/invoices"
  | "/quotes"
  | "/tables"
  | "/kitchen"
  | "/front-desk"
  | "/housekeeping"
  | "/catalog"
  | "/stock-movements"
  | "/stocktakes"
  | "/adjustments"
  | "/transfers"
  | "/lots"
  | "/devices"
  | "/purchases"
  | "/purchase-orders"
  | "/trade-ins"
  | "/customers"
  | "/suppliers"
  | "/money"
  | "/till"
  | "/reports"
  | "/warranties"
  | "/accounting"
  | "/settings"

export type NavDestination = {
  to: AppPath
  label: MessageKey
  icon: typeof Home01Icon
  roles: Role[]
  /** The shop feature the page needs. */
  feature?: keyof RetailCapabilities
  /** False keeps the page out of its section's phone dock. */
  dock?: false
  /** A small word after the name that marks a new page (hidden while open). */
  badge?: "new"
  /** A shop setting that may leave the page out for this person (`NavFeatures`). */
  access?: "agents"
}

/**
 * The shop's features plus what its own settings decide for this person:
 * `agentsHidden` once the server says they may not use agents.
 */
export type NavFeatures = RetailCapabilities & { agentsHidden?: boolean }

export type PanelId = "home" | "calendar" | DockSection | "settings"

/**
 * One rail icon and the panel it opens. `group` is a heading that folds
 * further pages away (Stock).
 */
export type NavPanel = {
  id: PanelId
  label: MessageKey
  icon: typeof Home01Icon
  items: NavDestination[]
  /**
   * The rail icon opens its one page instead of a panel, and that page fills
   * the window with the panel folded away (Calendar).
   */
  fullPage?: true
  group?: {
    id: string
    label: MessageKey
    pinnedLabel: MessageKey
    items: NavDestination[]
  }
}

export const INVENTORY_PRIMARY_PATHS: ReadonlySet<AppPath> = new Set([
  "/catalog",
  "/devices",
  "/stocktakes",
])
export const BOOKS_WORKSPACE_HEADER_PATHS: ReadonlySet<string> = new Set([
  "/purchases",
  "/purchase-orders",
  "/stock-movements",
  "/stocktakes",
  "/transfers",
])
export const FINANCE_QUICK_ACTION_LABELS: Partial<
  Record<MoneyActionId, MessageKey>
> = {
  "customer-payment": "shell.money.customerPayment",
  "customer-deposit": "shell.money.customerDeposit",
  "supplier-payment": "shell.money.supplierPayment",
  expense: "shell.money.expense",
}

export const NAV_PANELS: NavPanel[] = [
  {
    id: "home",
    label: "nav.home",
    icon: Home01Icon,
    // Today (the day's page) and the Dashboard's charts (owner direction,
    // 5 Dec 2026): the panel keeps the name Home, so no link repeats it.
    items: [
      { to: "/", label: "nav.today", icon: Home01Icon, roles: ALL_ROLES },
      {
        to: "/dashboard",
        label: "nav.dashboard",
        icon: DashboardCircleIcon,
        roles: ALL_ROLES,
      },
      {
        to: "/agents",
        label: "nav.agents",
        icon: SparklesIcon,
        roles: ALL_ROLES,
        badge: "new",
        access: "agents",
      },
    ],
  },
  {
    id: "calendar",
    label: "nav.calendar",
    icon: Calendar03Icon,
    fullPage: true,
    items: [
      {
        to: "/calendar",
        label: "nav.calendar",
        icon: Calendar03Icon,
        roles: ALL_ROLES,
        dock: false,
      },
    ],
  },
  {
    id: "sales",
    label: "nav.sales",
    icon: ShoppingCart01Icon,
    items: [
      {
        to: "/invoices",
        label: "nav.invoices",
        icon: Invoice01Icon,
        roles: ALL_ROLES,
      },
      {
        to: "/quotes",
        label: "nav.quotes",
        icon: FileDollarIcon,
        roles: ALL_ROLES,
      },
      {
        to: "/front-desk",
        label: "nav.frontDesk",
        icon: BedDoubleIcon,
        roles: ALL_ROLES,
        feature: "rooms",
      },
      {
        to: "/housekeeping",
        label: "nav.housekeeping",
        icon: CleaningBucketIcon,
        roles: ALL_ROLES,
        feature: "rooms",
      },
      {
        to: "/tables",
        label: "nav.tables",
        icon: Restaurant01Icon,
        roles: ALL_ROLES,
        feature: "table_service",
      },
      {
        to: "/kitchen",
        label: "nav.kitchen",
        icon: ChefHatIcon,
        roles: ALL_ROLES,
        feature: "table_service",
      },
      {
        to: "/warranties",
        label: "nav.warranties",
        icon: Shield01Icon,
        roles: ALL_ROLES,
        feature: "warranties",
      },
      {
        to: "/customers",
        label: "nav.customers",
        icon: UserGroupIcon,
        roles: ALL_ROLES,
      },
    ],
  },
  {
    id: "purchasing",
    label: "nav.purchasing",
    icon: ShoppingBag01Icon,
    items: [
      {
        to: "/purchases",
        label: "nav.purchases",
        icon: ShoppingBag01Icon,
        roles: BOOKS_ROLES,
      },
      {
        to: "/purchase-orders",
        label: "nav.purchaseOrders",
        icon: Task01Icon,
        roles: BOOKS_ROLES,
      },
      {
        to: "/trade-ins",
        label: "nav.tradeIns",
        icon: CardExchange01Icon,
        roles: BOOKS_ROLES,
        feature: "trade_ins",
      },
      {
        to: "/suppliers",
        label: "nav.suppliers",
        icon: DeliveryTruck01Icon,
        roles: ALL_ROLES,
      },
    ],
  },
  {
    id: "inventory",
    label: "nav.inventory",
    icon: Package01Icon,
    items: [
      {
        to: "/catalog",
        label: "nav.catalog",
        icon: GridViewIcon,
        roles: ALL_ROLES,
      },
      {
        to: "/devices",
        label: "nav.devices",
        icon: SmartPhone01Icon,
        roles: ALL_ROLES,
        feature: "device_identity",
      },
      {
        to: "/stocktakes",
        label: "nav.stockCounts",
        icon: Task01Icon,
        roles: BOOKS_ROLES,
      },
    ],
    group: {
      id: "stock",
      label: "nav.stock",
      pinnedLabel: "shell.pinnedStock",
      items: [
        {
          to: "/stock-movements",
          label: "nav.stockHistory",
          icon: PackageReceive01Icon,
          roles: BOOKS_ROLES,
        },
        {
          to: "/adjustments",
          label: "nav.stockCorrections",
          icon: Settings02Icon,
          roles: ["owner"],
        },
        {
          to: "/transfers",
          label: "nav.transfers",
          icon: DeliveryReturn01Icon,
          roles: BOOKS_ROLES,
        },
        {
          to: "/lots",
          label: "nav.batches",
          icon: Tag01Icon,
          roles: BOOKS_ROLES,
        },
      ],
    },
  },
  {
    id: "finance",
    label: "nav.money",
    icon: Money01Icon,
    items: [
      {
        to: "/till",
        label: "nav.till",
        icon: Wallet01Icon,
        roles: ALL_ROLES,
      },
      {
        to: "/money",
        label: "nav.cashPayments",
        icon: Money01Icon,
        roles: ALL_ROLES,
      },
      {
        to: "/accounting",
        label: "nav.accounting",
        icon: Invoice01Icon,
        roles: BOOKS_ROLES,
      },
      {
        to: "/reports",
        label: "nav.reports",
        icon: Analytics01Icon,
        roles: ALL_ROLES,
      },
    ],
  },
  {
    id: "settings",
    label: "nav.settings",
    icon: Settings01Icon,
    items: [
      {
        to: "/settings",
        label: "nav.settings",
        icon: Settings01Icon,
        roles: ALL_ROLES,
        dock: false,
      },
    ],
  },
]

export function panelDestinations(panel: NavPanel): NavDestination[] {
  return [...panel.items, ...(panel.group?.items ?? [])]
}

/**
 * The panel that owns a page, or null for pages outside every panel. A
 * full-page rail entry (Calendar) has no panel, so its page keeps the panel
 * that was showing.
 */
export function panelForPath(pathname: string): PanelId | null {
  // The Sell page belongs to Home: its sections list in Home's sidebar.
  if (pathIsActive(pathname, "/sell")) return "home"
  return (
    NAV_PANELS.find(
      (panel) =>
        !panel.fullPage &&
        panelDestinations(panel).some((item) => pathIsActive(pathname, item.to))
    )?.id ?? null
  )
}

/** Pages that fill the window with the sidebar panel folded to the rail. */
export function isFullPagePath(pathname: string): boolean {
  return NAV_PANELS.some(
    (panel) =>
      panel.fullPage &&
      panel.items.some((item) => pathIsActive(pathname, item.to))
  )
}

/** Whether a page sits in a panel's folding group (Stock). */
export function pathIsInPanelGroup(pathname: string): boolean {
  return NAV_PANELS.some((panel) =>
    panel.group?.items.some((item) => pathIsActive(pathname, item.to))
  )
}

/** The pages a section's phone dock offers to this person. */
export function dockDestinations(
  section: DockSection,
  role: Job | undefined,
  features: RetailCapabilities
): NavDestination[] {
  const panel = NAV_PANELS.find((entry) => entry.id === section)
  // A job with one page has no dock.
  if (!panel || !role || onlyPage(role)) return []
  return panelDestinations(panel).filter(
    (item) => item.dock !== false && canAccessDestination(item, role, features)
  )
}

/**
 * Focuses the first of these panel elements that exists, once the panel has
 * re-rendered; a row that moved or went away hands focus to the next
 * sensible place instead of dropping it to the page.
 */
export function focusPanelFirst(selectors: string[]) {
  requestAnimationFrame(() => {
    for (const selector of selectors) {
      const target = document.querySelector<HTMLElement>(
        `#sidebar-panel ${selector}`
      )
      if (target) {
        target.focus()
        return
      }
    }
  })
}

/** Focuses a panel row action by its label once the panel re-renders. */
export function focusPanelAction(label: string) {
  focusPanelFirst([`[aria-label="${label}"]`])
}

/** Focuses the panel's Hidden (n) row once it has rendered. */
export function focusHiddenMenu() {
  focusPanelFirst(["[data-hidden-menu]"])
}

/** A pinned row's own button (the link), found by the pin's address. */
export function pinRowSelector(href: string): string {
  return `[data-pin="${CSS.escape(href)}"] [data-sidebar="menu-button"]`
}

/** Hide ids (nav memory `hiddenRows`): a page row, or a whole group. */
export function pageRowId(path: string): string {
  return `page:${path}`
}
export function groupRowId(id: string): string {
  return `group:${id}`
}

/** A pin's page path: its address without the query or hash. */
export function pinPath(href: string): string {
  return href.split(/[?#]/)[0] ?? href
}

/**
 * A pinned page shows its name in the current language; a pinned record or
 * view shows the name the person gave it, else its own.
 */
export function navMemoryLabel(entry: NavMemoryEntry, t: Translate): string {
  if (entry.kind !== "page") return pinLabel(entry)
  const path = pinPath(entry.href)
  const destination = NAV_PANELS.flatMap(panelDestinations).find(
    (item) => item.to === path
  )
  return destination ? t(destination.label) : entry.label
}

export function navMemoryIcon(entry: NavMemoryEntry): typeof Home01Icon {
  switch (entry.kind) {
    case "customer":
      return UserIcon
    case "supplier":
      return DeliveryTruck01Icon
    case "invoice":
      return Invoice01Icon
    case "quote":
      return FileDollarIcon
    case "item":
      return GridViewIcon
    case "device":
      return SmartPhone01Icon
    case "view":
      // The register's own icon, so Overdue invoices reads as Invoices.
      return (
        NAV_PANELS.flatMap(panelDestinations).find(
          (item) => item.to === pinPath(entry.href)
        )?.icon ?? ListViewIcon
      )
    default: {
      const path = pinPath(entry.href)
      return (
        NAV_PANELS.flatMap(panelDestinations).find((item) => item.to === path)
          ?.icon ?? Home01Icon
      )
    }
  }
}

export function isPlainClick(event: MouseEvent<HTMLElement>): boolean {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  )
}

/**
 * Record full pages (`/customers/<id>`, `/suppliers/<id>`, `/devices/<id>`)
 * and the register address and search key their pinned or recent entry uses.
 */
const RECORD_PAGE_PATHS = [
  {
    pattern: /^\/customers\/([^/]+)$/,
    register: "/customers",
    key: "customer",
  },
  {
    pattern: /^\/suppliers\/([^/]+)$/,
    register: "/suppliers",
    key: "supplier",
  },
  {
    pattern: /^\/devices\/([^/]+)$/,
    register: "/devices",
    key: "device",
  },
] as const

/**
 * A pinned or recent entry is the current page when its path matches and
 * every search value it names is in the address, so a customer's entry
 * (`/customers?customer=<id>`) lights up only while that customer is open,
 * in the sheet or on their full page. Suppliers and devices work the same way.
 */
export function navEntryIsCurrent(
  href: string,
  location: { pathname: string; search: Record<string, unknown> }
): boolean {
  let pathname = location.pathname
  let search = location.search
  for (const page of RECORD_PAGE_PATHS) {
    const match = page.pattern.exec(location.pathname)
    if (match) {
      pathname = page.register
      search = { [page.key]: decodeURIComponent(match[1]) }
      break
    }
  }
  const [path, query = ""] = href.split("?")
  if (path !== pathname) return false
  for (const [key, value] of new URLSearchParams(query)) {
    const current = search[key]
    const text =
      typeof current === "string" || typeof current === "number"
        ? String(current)
        : ""
    if (text !== value) return false
  }
  return true
}

export function pathIsActive(pathname: string, to: AppPath): boolean {
  if (to === "/") {
    return pathname === "/"
  }
  return pathname === to || pathname.startsWith(`${to}/`)
}

export type DockSection = "sales" | "purchasing" | "inventory" | "finance"

/**
 * Whether a section's phone dock shows on this page. Sales editor and record
 * subpages (for example /invoices/new, /invoices/drafts/<id>, /quotes/new or
 * /quotes/<id>) have their own task actions, so only the Sales list pages
 * themselves show its dock.
 */
export function dockVisible(
  section: DockSection,
  items: readonly NavDestination[],
  pathname: string
): boolean {
  return items.some((item) =>
    section === "sales"
      ? pathname === item.to || pathname === `${item.to}/`
      : pathIsActive(pathname, item.to)
  )
}

export function canAccessDestination(
  destination: NavDestination,
  role: Job,
  features: NavFeatures
): boolean {
  // Such a job always has its own page, whatever the shop's features.
  const page = onlyPage(role)
  if (page) return onlyPageAllows(page, destination.to)
  // Shown until the server says no, so a slow or older server never hides it.
  if (destination.access === "agents" && features.agentsHidden) return false
  return (
    canRole(role, destination.roles) &&
    (!destination.feature || features[destination.feature])
  )
}

/** The Sell page's open section, "" for none chosen, null away from it. */
export function sellSectionOf(state: {
  location: { pathname: string; search: unknown }
}): string | null {
  if (state.location.pathname !== "/sell") return null
  const section: unknown = (state.location.search as { section?: unknown })
    .section
  return typeof section === "string" ? section : ""
}

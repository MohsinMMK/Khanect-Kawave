import { flushSync } from "react-dom"
import {
  isConsolePage,
  isPublicEntry,
  isStandalonePublicPage,
} from "@/lib/public-routes"
import { SidebarAccountMenu } from "@/components/sidebar-account-menu"
import { SidebarShopMenu } from "@/components/sidebar-shop-menu"
import { subscribeGettingStarted } from "@/components/getting-started-bus"
import { CommandPaletteMount } from "@/components/command-palette/command-palette-mount"
import { SessionAccessGate } from "@/components/session-access"
import { usePageArrival } from "@/lib/page-arrival"
import { useNewSale } from "@/features/sell/use-new-sale"
import {
  SaleWorkspaceMount,
  SaleWorkspaceProvider,
} from "@/features/sell/sale-workspace-provider"
import type { GettingStartedGuide as LoadedGuide } from "@/components/getting-started-guide"
import { OnboardingHost } from "@/components/onboarding/onboarding-host"
import { menuSectionIcon } from "@/features/catalog/menu-sections"
import {
  ALL_SECTION,
  KEYS_SECTION,
  movedTo,
  SERVICES_SECTION,
} from "@/features/sell/sell-catalog"
import { SellAddMenu } from "@/features/sell/sell-add-menu"
import { useSellSections } from "@/features/sell/sell-section-order"
import { fetchPosQuickKeys, fetchSellVariants } from "@/lib/api"
import { useSortableDrag } from "@/components/database/use-sortable-drag"
import { prefetchSell } from "@/lib/prefetch"
import { keys } from "@/lib/query-keys"
import "@/components/mobile-section-dock.css"
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ComponentType,
  type MouseEvent,
  type ReactNode,
} from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate, useRouterState } from "@tanstack/react-router"
import { cn } from "cn"
import {
  Analytics01Icon,
  Add01Icon,
  ArrowDown01Icon,
  ArrowUp01Icon,
  Cancel01Icon,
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
  MoreHorizontalIcon,
  Package01Icon,
  PackageReceive01Icon,
  PencilEdit01Icon,
  PinIcon,
  PinOffIcon,
  Refresh01Icon,
  SearchIcon,
  Settings01Icon,
  Settings02Icon,
  Shield01Icon,
  ShoppingBag01Icon,
  ShoppingCart01Icon,
  SmartPhone01Icon,
  Tag01Icon,
  Task01Icon,
  UserGroupIcon,
  UserIcon,
  DeliveryTruck01Icon,
  DashboardCircleIcon,
  DashboardSquare01Icon,
  Layers01Icon,
  Wrench01Icon,
  DragDropVerticalIcon,
  ViewIcon,
  ViewOffIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { useTheme } from "@/components/theme-provider"
import { Badge } from "@/components/ui/badge"
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer"
import { arrangeDockTabs, type DockTab } from "@/components/dock-layout"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { requestPaletteOpen } from "@/components/command-palette/palette-bus"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
  useSidebarFolded,
} from "@/components/ui/sidebar"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { needsFirstPassword } from "@/features/auth/first-password"
import { waitingForAccess } from "@/features/auth/shop-access"
import { newInvoiceLink } from "@/features/invoices/invoice-links"
import { MONEY_ACTIONS, type MoneyActionId } from "@/features/money/money-model"
import { usesCommandKey } from "@/features/sales-documents/use-editor-shortcuts"
import {
  SECTION_GROUP_LABELS,
  useSettingsSections,
} from "@/features/settings/settings-sections"
import { savedLogoSrc } from "@/features/settings/shop-logo-model"
import {
  LANGUAGE_OPTIONS,
  useT,
  type MessageKey,
  type Translate,
} from "@/lib/i18n/i18n"
import {
  NAV_MEMORY_LABEL_MAX,
  PIN_TARGET_PAGE,
  useNavMemory,
  usePinTarget,
  type DockLayout,
  type NavMemoryEntry,
} from "@/components/nav-memory"
import { useNavAttention } from "@/components/nav-attention"
import { NavAttentionDot } from "@/components/nav-attention-dot"
import {
  pinLabel,
  showUndoToast,
  useNavPinActions,
  useNavSidebarActions,
} from "@/components/nav-pin-actions"
import { Input } from "@/components/ui/input"
import { AppFrame } from "@/components/app-frame"
import { RecordPeekProvider } from "@/components/record-peek"
import { recordPeekTarget, useRecordPeek } from "@/components/record-peek-model"
import { ShopNoticesBar } from "@/components/shop-notices"
import { HeaderBand } from "@/components/header-band"
import { SidebarTitle } from "@/components/sidebar-title"
import { useSignOut } from "@/hooks/use-sign-out"
import { useAuth } from "@/lib/auth"
import { useAppearance } from "@/lib/appearance-context"
import type { AppearanceLanguage } from "@/lib/appearance"
import { useDirectionSetting } from "@/lib/direction-context"
import { settingsQueryOptions } from "@/lib/settings-query"
import { can } from "@/lib/permissions"
import { canRole } from "@/lib/roles"
import type { RetailCapabilities, Role } from "@/lib/types"

type AppPath =
  | "/"
  | "/dashboard"
  | "/calendar"
  | "/sell"
  | "/invoices"
  | "/quotes"
  | "/kitchen"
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
  | "/reports"
  | "/warranties"
  | "/accounting"
  | "/settings"

type NavDestination = {
  to: AppPath
  label: MessageKey
  icon: typeof Home01Icon
  roles: Role[]
  capability?: keyof RetailCapabilities
  /**
   * The capability is off unless the shop turned it on (table service), so
   * the page stays hidden until the shop's settings say it is on.
   */
  optIn?: true
  /** False keeps the page out of its section's phone dock. */
  dock?: false
}

type PanelId = "home" | "calendar" | DockSection | "settings"

/**
 * One rail icon and the panel it opens. `group` is a heading that folds
 * further pages away (Stock).
 */
type NavPanel = {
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

// Loads right after the first page instead of with it. If it cannot load,
// Getting started opens nothing and the shell keeps working.
const GettingStartedGuide = lazy<
  ComponentType<ComponentProps<typeof LoadedGuide>>
>(() =>
  import("@/components/getting-started-guide").then(
    (module) => ({ default: module.GettingStartedGuide }),
    (error: unknown) => {
      console.error("Could not load the getting started guide", error)
      return { default: () => null }
    }
  )
)

const ALL_ROLES: Role[] = ["owner", "accountant", "cashier"]
const BOOKS_ROLES: Role[] = ["owner", "accountant"]
const INVENTORY_PRIMARY_PATHS: ReadonlySet<AppPath> = new Set([
  "/catalog",
  "/devices",
  "/stocktakes",
])
const BOOKS_WORKSPACE_HEADER_PATHS: ReadonlySet<string> = new Set([
  "/purchases",
  "/purchase-orders",
  "/stock-movements",
  "/stocktakes",
  "/transfers",
])
const FINANCE_QUICK_ACTION_LABELS: Partial<Record<MoneyActionId, MessageKey>> =
  {
    "customer-payment": "shell.money.customerPayment",
    "customer-deposit": "shell.money.customerDeposit",
    "supplier-payment": "shell.money.supplierPayment",
    expense: "shell.money.expense",
  }

const NAV_PANELS: NavPanel[] = [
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
        to: "/kitchen",
        label: "nav.kitchen",
        icon: ChefHatIcon,
        roles: ALL_ROLES,
        capability: "table_service",
        optIn: true,
      },
      {
        to: "/warranties",
        label: "nav.warranties",
        icon: Shield01Icon,
        roles: ALL_ROLES,
        capability: "warranties",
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
        capability: "trade_ins",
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
        capability: "device_identity",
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

function panelDestinations(panel: NavPanel): NavDestination[] {
  return [...panel.items, ...(panel.group?.items ?? [])]
}

/**
 * The panel that owns a page, or null for pages outside every panel. A
 * full-page rail entry (Calendar) has no panel, so its page keeps the panel
 * that was showing.
 */
function panelForPath(pathname: string): PanelId | null {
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
function isFullPagePath(pathname: string): boolean {
  return NAV_PANELS.some(
    (panel) =>
      panel.fullPage &&
      panel.items.some((item) => pathIsActive(pathname, item.to))
  )
}

/** Whether a page sits in a panel's folding group (Stock). */
function pathIsInPanelGroup(pathname: string): boolean {
  return NAV_PANELS.some((panel) =>
    panel.group?.items.some((item) => pathIsActive(pathname, item.to))
  )
}

/** The pages a section's phone dock offers to this person. */
function dockDestinations(
  section: DockSection,
  role: Role | undefined,
  capabilities?: RetailCapabilities
): NavDestination[] {
  const panel = NAV_PANELS.find((entry) => entry.id === section)
  if (!panel || !role) return []
  return panelDestinations(panel).filter(
    (item) =>
      item.dock !== false && canAccessDestination(item, role, capabilities)
  )
}

/**
 * Focuses the first of these panel elements that exists, once the panel has
 * re-rendered; a row that moved or went away hands focus to the next
 * sensible place instead of dropping it to the page.
 */
function focusPanelFirst(selectors: string[]) {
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
function focusPanelAction(label: string) {
  focusPanelFirst([`[aria-label="${label}"]`])
}

/** Focuses the panel's Hidden (n) row once it has rendered. */
function focusHiddenMenu() {
  focusPanelFirst(["[data-hidden-menu]"])
}

/** A pinned row's own button (the link), found by the pin's address. */
function pinRowSelector(href: string): string {
  return `[data-pin="${CSS.escape(href)}"] [data-sidebar="menu-button"]`
}

/** Hide ids (nav memory `hiddenRows`): a page row, or a whole group. */
function pageRowId(path: string): string {
  return `page:${path}`
}
function groupRowId(id: string): string {
  return `group:${id}`
}

/** A pin's page path: its address without the query or hash. */
function pinPath(href: string): string {
  return href.split(/[?#]/)[0] ?? href
}

/**
 * A pinned page shows its name in the current language; a pinned record or
 * view shows the name the person gave it, else its own.
 */
function navMemoryLabel(entry: NavMemoryEntry, t: Translate): string {
  if (entry.kind !== "page") return pinLabel(entry)
  const path = pinPath(entry.href)
  const destination = NAV_PANELS.flatMap(panelDestinations).find(
    (item) => item.to === path
  )
  return destination ? t(destination.label) : entry.label
}

function navMemoryIcon(entry: NavMemoryEntry): typeof Home01Icon {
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

function isPlainClick(event: MouseEvent<HTMLElement>): boolean {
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
function navEntryIsCurrent(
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

function pathIsActive(pathname: string, to: AppPath): boolean {
  if (to === "/") {
    return pathname === "/"
  }
  return pathname === to || pathname.startsWith(`${to}/`)
}

type DockSection = "sales" | "purchasing" | "inventory" | "finance"

/**
 * Whether a section's phone dock shows on this page. Sales editor and record
 * subpages (for example /invoices/new, /invoices/drafts/<id>, /quotes/new or
 * /quotes/<id>) have their own task actions, so only the Sales list pages
 * themselves show its dock.
 */
function dockVisible(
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

function canAccessDestination(
  destination: NavDestination,
  role: Role,
  capabilities?: RetailCapabilities
): boolean {
  return (
    canRole(role, destination.roles) &&
    (!destination.capability ||
      (destination.optIn
        ? capabilities?.[destination.capability] === true
        : capabilities?.[destination.capability] !== false))
  )
}

function ChromeControls({
  language,
  dark,
  onLanguage,
  onTheme,
}: {
  language: AppearanceLanguage
  dark: boolean
  onLanguage: (language: AppearanceLanguage) => void
  onTheme: () => void
}) {
  const t = useT()
  // Offer the other language, named in that language.
  const other = LANGUAGE_OPTIONS.find((option) => option.value !== language)
  return (
    <div className="ms-auto flex max-w-full min-w-0 flex-wrap items-center justify-end gap-2">
      {other ? (
        <Button
          variant="outline"
          size="sm"
          lang={other.value}
          onClick={() => onLanguage(other.value)}
        >
          {other.label}
        </Button>
      ) : null}
      <Button variant="outline" size="sm" onClick={onTheme}>
        {dark ? t("shell.theme.light") : t("shell.theme.dark")}
      </Button>
    </div>
  )
}

const ROLE_LABELS: Record<Role, MessageKey> = {
  owner: "shell.role.owner",
  accountant: "shell.role.accountant",
  cashier: "shell.role.cashier",
}

/** A recent record; opens through the router on a plain click. */
function NavMemoryRow({ entry }: { entry: NavMemoryEntry }) {
  return (
    <SidebarMenuItem>
      <NavMemoryButton entry={entry} />
    </SidebarMenuItem>
  )
}

/** A pinned or recent entry's button; opens through the router on a plain click. */
function NavMemoryButton({ entry }: { entry: NavMemoryEntry }) {
  const t = useT()
  const navigate = useNavigate()
  const { setOpenMobile } = useSidebar()
  const peek = useRecordPeek()
  const peekTarget = recordPeekTarget(entry.href)
  const onPage = useRouterState({
    select: (state) => navEntryIsCurrent(entry.href, state.location),
  })
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const peeked =
    peekTarget !== null &&
    peek?.target?.kind === peekTarget.kind &&
    peek.target.id === peekTarget.id
  const active = onPage || peeked
  const label = navMemoryLabel(entry, t)
  return (
    <SidebarMenuButton
      render={<a href={entry.href} />}
      size="panel"
      // A renamed pin still says what it is.
      tooltip={{
        children: entry.customLabel
          ? `${entry.customLabel} · ${entry.label}`
          : label,
        side: "inline-end",
      }}
      isActive={active}
      aria-current={active ? "page" : undefined}
      onClick={(event) => {
        setOpenMobile(false)
        if (!isPlainClick(event)) return
        event.preventDefault()
        // Already open (a customer's full page included): stay put.
        if (active) return
        // A customer, supplier or device opens as a drawer over the page
        // in use, so closing it comes straight back here. On its own
        // register it opens there as usual.
        if (peek && peekTarget && !pathname.startsWith(peekTarget.register)) {
          peek.open(peekTarget)
          return
        }
        void navigate({ href: entry.href })
      }}
    >
      <HugeiconsIcon
        icon={navMemoryIcon(entry)}
        strokeWidth={1.8}
        aria-hidden="true"
      />
      <span dir="auto">{label}</span>
    </SidebarMenuButton>
  )
}

/** Pins Home shows before "Show all". */
const HOME_PINS_SHOWN = 6

type PinnedRow = {
  href: string
  /** The name the row shows, in the current language. */
  label: string
  icon: typeof Home01Icon
  /** A pinned record can take a name of its own; a page keeps its name. */
  rename?: { name: string; current: string }
  /** The row's own button, without its action. */
  button: ReactNode
  /** Hides the page from the sidebar; absent when it cannot be hidden. */
  onHide?: () => void
}

/**
 * A run of pinned rows in the person's order (9 Dec 2026). Each row's
 * action drags it with a mouse; pressing it opens Rename (records only),
 * Move up, Move down and Unpin, which is also the way on phones and from
 * the keyboard. The list is one shared order: a panel reorders the pins it
 * shows among the places they hold.
 */
function PinnedList({ rows, after }: { rows: PinnedRow[]; after?: ReactNode }) {
  const t = useT()
  const pins = useNavPinActions()
  const { renamePin } = useNavMemory()
  const listRef = useRef<HTMLUListElement>(null)
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const order = rows.map((row) => row.href)
  const drag = useSortableDrag<string>({
    axis: "y",
    keys: order,
    getGroup: (href) => {
      const row = listRef.current?.querySelector<HTMLElement>(
        `[data-pin="${CSS.escape(href)}"]`
      )
      return row ? [row] : []
    },
    onDrop: (href, to, current) =>
      pins.order(movedTo(current, current.indexOf(href), to)),
  })
  const movable = rows.length > 1

  function move(place: number, by: -1 | 1) {
    pins.order(movedTo(order, place, place + by))
  }

  return (
    <SidebarMenu ref={listRef}>
      {rows.map((row, place) =>
        renaming === row.href && row.rename ? (
          <PinRenameRow
            key={row.href}
            icon={row.icon}
            name={row.rename.name}
            current={row.rename.current}
            onDone={(label, refocus) => {
              if (label !== undefined) renamePin(row.href, label)
              setRenaming(null)
              // The field is gone; Enter or Escape hands focus back to the
              // row's button. Leaving the field by clicking away keeps
              // focus where the person put it.
              if (refocus) focusPanelFirst([pinRowSelector(row.href)])
            }}
          />
        ) : (
          <SidebarMenuItem
            key={row.href}
            data-pin={row.href}
            held={drag.heldKey === row.href}
          >
            {row.button}
            <DropdownMenu
              open={menuFor === row.href}
              onOpenChange={(open) => setMenuFor(open ? row.href : null)}
            >
              <DropdownMenuTrigger
                render={
                  <SidebarMenuAction
                    showOnHover
                    aria-label={t("shell.pinMenu", { label: row.label })}
                    className={movable ? "cursor-grab" : undefined}
                    onPointerDownCapture={
                      movable
                        ? (event) => {
                            // Touch keeps the plain menu; a mouse drags,
                            // and a press opens the menu.
                            if (event.pointerType === "touch") return
                            drag.start(event, row.href, () =>
                              setMenuFor(row.href)
                            )
                          }
                        : undefined
                    }
                  />
                }
              >
                <HugeiconsIcon
                  icon={movable ? DragDropVerticalIcon : MoreHorizontalIcon}
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-52">
                {row.rename ? (
                  <DropdownMenuItem onClick={() => setRenaming(row.href)}>
                    <HugeiconsIcon
                      icon={PencilEdit01Icon}
                      strokeWidth={1.8}
                      aria-hidden="true"
                    />
                    {t("shell.pinRename")}
                  </DropdownMenuItem>
                ) : null}
                {movable ? (
                  <DropdownMenuGroup>
                    <DropdownMenuItem
                      disabled={place === 0}
                      onClick={() => move(place, -1)}
                    >
                      <HugeiconsIcon
                        icon={ArrowUp01Icon}
                        strokeWidth={1.8}
                        aria-hidden="true"
                      />
                      {t("shell.sellMoveUp")}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={place === rows.length - 1}
                      onClick={() => move(place, 1)}
                    >
                      <HugeiconsIcon
                        icon={ArrowDown01Icon}
                        strokeWidth={1.8}
                        aria-hidden="true"
                      />
                      {t("shell.sellMoveDown")}
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                ) : null}
                <DropdownMenuItem
                  onClick={() => {
                    pins.unpin(row.href, row.label)
                    // This row, and the menu that owned focus, are gone:
                    // the next pin, else the previous, else where the
                    // list was.
                    const neighbours = [rows[place + 1], rows[place - 1]]
                    focusPanelFirst([
                      ...neighbours.flatMap((neighbour) =>
                        neighbour ? [pinRowSelector(neighbour.href)] : []
                      ),
                      `a[href="${CSS.escape(row.href)}"]`,
                      `[aria-label="${t("shell.groupMenu", { name: t("shell.pinned") })}"]`,
                      "nav a, nav button",
                    ])
                  }}
                >
                  <HugeiconsIcon
                    icon={PinOffIcon}
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                  {t("shell.unpinShort")}
                </DropdownMenuItem>
                {row.onHide ? (
                  <DropdownMenuItem onClick={row.onHide}>
                    <HugeiconsIcon
                      icon={ViewOffIcon}
                      strokeWidth={1.8}
                      aria-hidden="true"
                    />
                    {t("shell.hideFromSidebar")}
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        )
      )}
      {after}
    </SidebarMenu>
  )
}

/**
 * A pin's name as an open field, in the row's place: Enter or leaving it
 * keeps the name, Escape puts the old one back, and a blank name (or the
 * record's own) goes back to the record's name.
 */
function PinRenameRow({
  icon,
  name,
  current,
  onDone,
}: {
  icon: typeof Home01Icon
  /** The record's own name. */
  name: string
  current: string
  /**
   * The new name, or undefined to keep the old one; `refocus` is true when a
   * key ended the edit, so focus goes back to the row.
   */
  onDone: (label: string | undefined, refocus: boolean) => void
}) {
  const t = useT()
  const inputRef = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  useEffect(() => {
    // After the row menu has closed and handed focus back.
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    })
    return () => cancelAnimationFrame(frame)
  }, [])
  function finish(label: string | undefined, refocus: boolean) {
    if (done.current) return
    done.current = true
    onDone(label, refocus)
  }
  return (
    <SidebarMenuItem>
      <div className="flex min-h-11 items-center gap-2 px-2">
        <HugeiconsIcon
          icon={icon}
          strokeWidth={1.8}
          aria-hidden="true"
          className="size-4 shrink-0"
        />
        <Input
          ref={inputRef}
          size="sm"
          dir="auto"
          defaultValue={current}
          maxLength={NAV_MEMORY_LABEL_MAX}
          placeholder={name}
          aria-label={t("shell.pinRenameField", { label: name })}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault()
              finish(event.currentTarget.value, true)
            } else if (event.key === "Escape") {
              event.preventDefault()
              event.stopPropagation()
              finish(undefined, true)
            }
          }}
          onBlur={(event) => finish(event.currentTarget.value, false)}
        />
      </div>
    </SidebarMenuItem>
  )
}

/** A heading in the panel; a closed sidebar shows only the rows' icons. */
function PanelGroupLabel({
  className,
  ...props
}: ComponentProps<typeof SidebarGroupLabel>) {
  return (
    <SidebarGroupLabel
      className={cn("group-data-[collapsible=icon]:hidden", className)}
      {...props}
    />
  )
}

/**
 * A heading that folds its rows in place, like Recent or Stock. A closed
 * sidebar has no heading to press, so its rows stay showing as icons.
 */
function FoldingGroup({
  label,
  open,
  onOpenChange,
  action,
  children,
}: {
  label: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** A heading action, such as a menu with Hide from sidebar. */
  action?: ReactNode
  children: ReactNode
}) {
  const folded = useSidebarFolded()
  return (
    <Collapsible open={folded || open} onOpenChange={onOpenChange}>
      <SidebarGroup size="compact">
        <PanelGroupLabel render={<CollapsibleTrigger />}>
          {label}
          <HugeiconsIcon
            icon={ArrowDown01Icon}
            strokeWidth={2}
            aria-hidden="true"
            className={`ms-1 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
          />
        </PanelGroupLabel>
        {action}
        <CollapsibleContent>
          <SidebarGroupContent>{children}</SidebarGroupContent>
        </CollapsibleContent>
      </SidebarGroup>
    </Collapsible>
  )
}

/**
 * A group heading's menu (9 Dec 2026): the group's own actions, such as
 * Clear recent, then Hide from sidebar. It sits where a heading action does;
 * `className` moves it along when another action holds the end (Sell's +).
 */
function GroupMenu({
  groupId,
  name,
  canHide = true,
  className,
  children,
}: {
  groupId: string
  name: string
  /** False keeps the last rows of a panel from being hidden away. */
  canHide?: boolean
  className?: string
  children?: ReactNode
}) {
  const t = useT()
  const sidebar = useNavSidebarActions()
  if (!canHide && !children) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <SidebarGroupAction
            aria-label={t("shell.groupMenu", { name })}
            className={className}
          />
        }
      >
        <HugeiconsIcon
          icon={MoreHorizontalIcon}
          strokeWidth={1.8}
          aria-hidden="true"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-52">
        {children}
        {canHide ? (
          <DropdownMenuItem
            onClick={() => {
              if (sidebar.hide(groupRowId(groupId), name)) focusHiddenMenu()
            }}
          >
            <HugeiconsIcon
              icon={ViewOffIcon}
              strokeWidth={1.8}
              aria-hidden="true"
            />
            {t("shell.hideFromSidebar")}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The Sell page's open section, "" for none chosen, null away from it. */
function sellSectionOf(state: {
  location: { pathname: string; search: unknown }
}): string | null {
  if (state.location.pathname !== "/sell") return null
  const section: unknown = (state.location.search as { section?: unknown })
    .section
  return typeof section === "string" ? section : ""
}

/**
 * The panel's one Hidden (n) row (9 Dec 2026), at its foot, only while
 * something is hidden. Its menu lists each hidden page, group and (on Home)
 * Sell section with a Show action, then Reset sidebar. The closed strip
 * leaves it out.
 */
function SidebarHiddenMenu({
  entries,
  includeSell,
  canArrange,
}: {
  /** Hidden pages and groups of the shown panel, by their hide ids. */
  entries: { id: string; name: string }[]
  /** Home lists the Sell sections hidden from its Sell group too. */
  includeSell: boolean
  canArrange: boolean
}) {
  const t = useT()
  const folded = useSidebarFolded()
  const sidebar = useNavSidebarActions()
  const openSection = useRouterState({ select: sellSectionOf })
  const sell = useSellSections({
    openSection,
    canEdit: includeSell && canArrange,
    orderFailed: t("shell.sellOrderFailed"),
  })
  const sellHidden = includeSell ? sell.hidden : []
  const count = entries.length + sellHidden.length
  if (count === 0 || folded) return null
  return (
    <SidebarGroup size="compact">
      <SidebarGroupContent>
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<SidebarMenuButton size="panel" data-hidden-menu="" />}
              >
                <HugeiconsIcon
                  icon={ViewOffIcon}
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
                <span>{t("shell.hiddenCount", { count })}</span>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-56">
                {entries.map((entry) => (
                  <DropdownMenuItem
                    key={entry.id}
                    onClick={() => sidebar.show(entry.id)}
                  >
                    <HugeiconsIcon
                      icon={ViewIcon}
                      strokeWidth={1.8}
                      aria-hidden="true"
                    />
                    <span dir="auto">
                      {t("shell.showRow", { name: entry.name })}
                    </span>
                  </DropdownMenuItem>
                ))}
                {sellHidden.map((section) => (
                  <DropdownMenuItem
                    key={section.id}
                    onClick={() => sell.setHidden(section.id, false)}
                  >
                    <HugeiconsIcon
                      icon={ViewIcon}
                      strokeWidth={1.8}
                      aria-hidden="true"
                    />
                    <span dir="auto">
                      {t("shell.showRow", { name: section.name })}
                    </span>
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={sidebar.reset}>
                  <HugeiconsIcon
                    icon={Refresh01Icon}
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                  {t("shell.resetSidebar")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}

/**
 * Right-click on the panel's empty background or a heading (never a link
 * row, so the browser's "open in new tab" stays) opens this small menu at
 * the pointer with Reset sidebar.
 */
function SidebarContextMenu({
  at,
  onClose,
}: {
  at: { x: number; y: number } | null
  onClose: () => void
}) {
  const t = useT()
  const sidebar = useNavSidebarActions()
  if (!at) return null
  const { x, y } = at
  return (
    <DropdownMenu
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DropdownMenuContent
        align="start"
        sideOffset={0}
        className="w-48"
        anchor={{
          getBoundingClientRect: () => ({
            x,
            y,
            top: y,
            left: x,
            right: x,
            bottom: y,
            width: 0,
            height: 0,
            toJSON: () => ({}),
          }),
        }}
      >
        <DropdownMenuItem onClick={sidebar.reset}>
          <HugeiconsIcon
            icon={Refresh01Icon}
            strokeWidth={1.8}
            aria-hidden="true"
          />
          {t("shell.resetSidebar")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * Home's Sell group (owner decisions, 3 and 4 Dec 2026): the till's sections
 * as links into the Sell page. It reads the lists the app warms for a sale,
 * so it asks for nothing; a role that cannot sell never has them and sees no
 * group. People who edit the catalog arrange the sections for the whole shop
 * (drag, or Move up and down in a row's menu); everyone can hide sections
 * from their own sidebar and show them again from Hidden. Its heading is
 * the panel's lead (5 Dec 2026), with a "+" for a new section, brand or tag.
 */
function SellPanelGroup({
  servicesOn,
  canArrange,
  canAddBrand,
  canAddTag,
  hidden,
  onNavigate,
}: {
  servicesOn: boolean
  canArrange: boolean
  /** Catalog edit as the Owner or Accountant, who may add brands. */
  canAddBrand: boolean
  /** Catalog edit and table fields, for the items' Tags field. */
  canAddTag: boolean
  /** Hidden from the sidebar (Hidden (n) brings it back); it still warms the till. */
  hidden: boolean
  onNavigate: () => void
}) {
  const t = useT()
  const sidebar = useNavSidebarActions()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const variants = useQuery({
    queryKey: keys.sellVariants,
    queryFn: fetchSellVariants,
    enabled: false,
  })
  const loaded = variants.data !== undefined
  // Warm the till's lists now rather than after the sale's own short wait,
  // so the group is there when Home opens instead of pushing Pinned down.
  useEffect(() => {
    if (!loaded) void prefetchSell(queryClient)
  }, [loaded, queryClient])
  const quickKeys = useQuery({
    queryKey: keys.posQuickKeys,
    queryFn: fetchPosQuickKeys,
    enabled: false,
  })
  // The page's section, or null away from the Sell page.
  const onSellSection = useRouterState({ select: sellSectionOf })
  // Shared with the Sell page's section tabs: the shop's order and the
  // person's hidden sections.
  const {
    sections: allSections,
    shown: shownSections,
    movable,
    isHidden,
    setHidden,
    arrange: arrangeSections,
  } = useSellSections({
    openSection: onSellSection,
    canEdit: canArrange,
    orderFailed: t("shell.sellOrderFailed"),
  })
  const [menuFor, setMenuFor] = useState<string | null>(null)
  // Each change says so with Undo (9 Dec 2026); a move puts the shop's
  // order back, a hide shows the section again.
  // The group shows the new order at once, but only a saved order says so:
  // a failed save shows just its error, with the old order back.
  async function arrange(order: string[]) {
    const before = movable
    if (!(await arrangeSections(order))) return
    showUndoToast(t("shell.sellMoved"), () => void arrangeSections(before), t)
  }
  function move(id: string, by: -1 | 1) {
    const from = movable.indexOf(id)
    const to = from + by
    if (from < 0 || to < 0 || to >= movable.length) return
    void arrange(movedTo(movable, from, to))
  }
  function hide(id: string, label: string) {
    sidebar.hideSection(id, label)
  }
  const listRef = useRef<HTMLUListElement>(null)

  const drag = useSortableDrag<string>({
    axis: "y",
    keys: movable,
    getGroup: (id) => {
      const row = listRef.current?.querySelector<HTMLElement>(
        `[data-sell-section="${CSS.escape(id)}"]`
      )
      return row ? [row] : []
    },
    onDrop: (id, to, order) =>
      void arrange(movedTo(order, order.indexOf(id), to)),
  })

  if (!variants.data || hidden) return null
  // As on the page: service keys go when Services are switched off.
  const hasKeys = (quickKeys.data?.pages ?? []).some((page) =>
    page.keys.some((key) => servicesOn || key.kind !== "service")
  )
  // With no section chosen the page opens on Keys when the shop has them,
  // else on all its items (a shop with none opens on the device form).
  const shown =
    onSellSection ||
    (hasKeys
      ? KEYS_SECTION
      : variants.data.length > 0
        ? ALL_SECTION
        : undefined)
  const rows: {
    id: string
    label: string
    icon: typeof Add01Icon
    name?: string
  }[] = [
    ...(hasKeys
      ? [
          {
            id: KEYS_SECTION,
            label: t("shell.sellKeys"),
            icon: DashboardSquare01Icon,
          },
        ]
      : []),
    { id: ALL_SECTION, label: t("shell.sellAll"), icon: Layers01Icon },
    ...shownSections.map((section) => ({
      id: section.id,
      label: `${section.name} (${section.count})`,
      icon: menuSectionIcon(section.icon),
      name: section.name,
    })),
    ...(servicesOn
      ? [
          {
            id: SERVICES_SECTION,
            label: t("shell.sellServices"),
            icon: Wrench01Icon,
          },
        ]
      : []),
  ]
  return (
    <SidebarGroup size="compact">
      <PanelGroupLabel size="lead">{t("shell.sell")}</PanelGroupLabel>
      <SellAddMenu
        trigger={<SidebarGroupAction aria-label={t("shell.sellAdd")} />}
        sections={allSections}
        canSection={canArrange}
        canBrand={canAddBrand}
        canTag={canAddTag}
        onSectionOpen={(id) => {
          void navigate({ to: "/sell", search: { section: id } })
          onNavigate()
        }}
      />
      <GroupMenu groupId="sell" name={t("shell.sell")} className="end-10" />
      <SidebarGroupContent>
        <SidebarMenu ref={listRef}>
          {rows.map((row) => {
            const active = onSellSection !== null && shown === row.id
            const place = movable.indexOf(row.id)
            const arrangeable = canArrange && place >= 0
            return (
              <SidebarMenuItem
                key={row.id}
                data-sell-section={row.id}
                held={drag.heldKey === row.id}
              >
                <SidebarMenuButton
                  render={<Link to="/sell" search={{ section: row.id }} />}
                  size="panel"
                  tooltip={{ children: row.label, side: "inline-end" }}
                  isActive={active}
                  aria-current={active ? "page" : undefined}
                  onClick={onNavigate}
                >
                  <HugeiconsIcon
                    icon={row.icon}
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                  <span dir="auto">{row.label}</span>
                </SidebarMenuButton>
                {row.name !== undefined ? (
                  <DropdownMenu
                    open={menuFor === row.id}
                    onOpenChange={(open) => setMenuFor(open ? row.id : null)}
                  >
                    <DropdownMenuTrigger
                      render={
                        <SidebarMenuAction
                          showOnHover
                          aria-label={t("shell.sellSectionMenu", {
                            section: row.name,
                          })}
                          className={arrangeable ? "cursor-grab" : undefined}
                          onPointerDownCapture={
                            arrangeable
                              ? (event) => {
                                  // Touch keeps the plain menu; a mouse
                                  // drags, and a press opens the menu.
                                  if (event.pointerType === "touch") return
                                  drag.start(event, row.id, () =>
                                    setMenuFor(row.id)
                                  )
                                }
                              : undefined
                          }
                        />
                      }
                    >
                      <HugeiconsIcon
                        icon={
                          arrangeable
                            ? DragDropVerticalIcon
                            : MoreHorizontalIcon
                        }
                        strokeWidth={1.8}
                        aria-hidden="true"
                      />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent className="w-52">
                      {arrangeable ? (
                        <DropdownMenuGroup>
                          <DropdownMenuItem
                            disabled={place === 0}
                            onClick={() => move(row.id, -1)}
                          >
                            <HugeiconsIcon
                              icon={ArrowUp01Icon}
                              strokeWidth={1.8}
                              aria-hidden="true"
                            />
                            {t("shell.sellMoveUp")}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            disabled={place === movable.length - 1}
                            onClick={() => move(row.id, 1)}
                          >
                            <HugeiconsIcon
                              icon={ArrowDown01Icon}
                              strokeWidth={1.8}
                              aria-hidden="true"
                            />
                            {t("shell.sellMoveDown")}
                          </DropdownMenuItem>
                        </DropdownMenuGroup>
                      ) : null}
                      {/* The open section shows even when hidden; it can
                          be shown again from here. */}
                      {isHidden(row.id) ? (
                        <DropdownMenuItem
                          onClick={() => setHidden(row.id, false)}
                        >
                          <HugeiconsIcon
                            icon={ViewIcon}
                            strokeWidth={1.8}
                            aria-hidden="true"
                          />
                          {t("shell.sellShowInSidebar")}
                        </DropdownMenuItem>
                      ) : (
                        <DropdownMenuItem
                          onClick={() => hide(row.id, row.label)}
                        >
                          <HugeiconsIcon
                            icon={ViewOffIcon}
                            strokeWidth={1.8}
                            aria-hidden="true"
                          />
                          {t("shell.sellHide")}
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </SidebarMenuItem>
            )
          })}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}

/** Screen-reader words that follow a name with something waiting. */
function AttentionText() {
  const t = useT()
  return <span className="sr-only">{`, ${t("shell.needsAttention")}`}</span>
}

function AppSidebar({
  role,
  rtl,
  userId,
  username,
  email,
  shopName,
  shopLogo,
  capabilities,
  onSignOut,
}: {
  role: Role
  rtl: boolean
  userId: string
  username: string
  /** The sign-in email under the name in the account row. */
  email?: string | null
  shopName?: string
  shopLogo?: string | null
  capabilities?: RetailCapabilities
  onSignOut: () => Promise<void>
}) {
  const { isMobile, setOpenMobile } = useSidebar()
  const folded = useSidebarFolded()
  const { openSale, warmSale } = useNewSale()
  const t = useT()
  const navigate = useNavigate()
  const memory = useNavMemory()
  const sidebar = useNavSidebarActions()
  // Pages with something waiting (the quiet dots); only pages the person can
  // open are ever checked against it below.
  const attention = useNavAttention()
  const [guideOpen, setGuideOpen] = useState(false)
  // Where a right-click opened the Reset sidebar menu.
  const [contextAt, setContextAt] = useState<{ x: number; y: number } | null>(
    null
  )
  // The command palette's Getting started row opens the guide.
  useEffect(() => subscribeGettingStarted(() => setGuideOpen(true)), [])
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const routePanelId = panelForPath(pathname)
  const routeInGroup = pathIsInPanelGroup(pathname)
  const [selection, setSelection] = useState({
    pathname,
    panelId: routePanelId ?? ("home" as PanelId),
    picked: false,
  })
  // The fold opens when a route lands inside it but stays closable there.
  const [stockOpen, setStockOpen] = useState(routeInGroup)
  // A page outside every panel (a document) keeps the panel that opened it.
  if (selection.pathname !== pathname) {
    setSelection({
      pathname,
      panelId: routePanelId ?? selection.panelId,
      picked: false,
    })
    if (routeInGroup) setStockOpen(true)
  }
  const shownPanelId =
    selection.pathname === pathname
      ? selection.panelId
      : (routePanelId ?? selection.panelId)
  const recentOpen = memory.isGroupOpen("recent")
  const pins = useNavPinActions()
  const [allPinsShown, setAllPinsShown] = useState(false)
  // The pin of the page on screen stays in view when the list is cut short.
  const currentPinHref = useRouterState({
    select: (state) =>
      memory.pinned.find((entry) =>
        navEntryIsCurrent(entry.href, state.location)
      )?.href ?? null,
  })
  // A pinned page the person can no longer open stays saved but out of view.
  // A view pin is an address with a query, so a pin is matched by its path.
  const homePins = memory.pinned.filter((entry) => {
    if (entry.kind !== "page" && entry.kind !== "view") return true
    const path = pinPath(entry.href)
    const destinations = NAV_PANELS.flatMap(panelDestinations).filter(
      (item) => item.to === path
    )
    return (
      destinations.length === 0 ||
      destinations.some((item) =>
        canAccessDestination(item, role, capabilities)
      )
    )
  })
  // Home shows the first few pins, the current one, then Show all (9 Dec 2026).
  const homePinnedEntries =
    allPinsShown || homePins.length <= HOME_PINS_SHOWN
      ? homePins
      : homePins.filter(
          (entry, place) =>
            place < HOME_PINS_SHOWN || entry.href === currentPinHref
        )
  const books = canRole(role, BOOKS_ROLES)
  // Create shortcuts follow the person's permissions as well as the role.
  const { user } = useAuth()
  const searchLabel = t("shell.searchWithShortcut", {
    shortcut: usesCommandKey() ? "⌘K" : "Ctrl K",
  })
  const visiblePanels = NAV_PANELS.filter((panel) =>
    panelDestinations(panel).some((item) =>
      canAccessDestination(item, role, capabilities)
    )
  )
  // A rail icon dots when any page of its section does, even one the person
  // hid from the list.
  const panelNeedsAttention = (panel: NavPanel) =>
    panelDestinations(panel).some(
      (item) =>
        attention.has(item.to) && canAccessDestination(item, role, capabilities)
    )
  const shownPanel =
    visiblePanels.find((panel) => panel.id === shownPanelId) ?? visiblePanels[0]
  // Hidden rows (9 Dec 2026) only thin out what this panel lists. The open
  // page always shows, and Settings never hides.
  const canHideHere = shownPanel.id !== "settings"
  const pageHidden = (item: NavDestination) =>
    canHideHere &&
    memory.isRowHidden(pageRowId(item.to)) &&
    !pathIsActive(pathname, item.to)
  const accessibleItems = shownPanel.items.filter((item) =>
    canAccessDestination(item, role, capabilities)
  )
  const accessibleGroupItems =
    shownPanel.group?.items.filter((item) =>
      canAccessDestination(item, role, capabilities)
    ) ?? []
  const panelItems = accessibleItems.filter((item) => !pageHidden(item))
  const groupItems = accessibleGroupItems.filter((item) => !pageHidden(item))
  // The fold (Stock) hides as a whole, except while one of its pages is open.
  const foldHidden =
    canHideHere &&
    shownPanel.group !== undefined &&
    memory.isRowHidden(groupRowId(shownPanel.group.id)) &&
    !routeInGroup
  // Pinned pages leave their list and lead the panel in the order pinned.
  const pinOrder = new Map(
    memory.pinned.map((entry, index) => [entry.href, index])
  )
  const pinnable = shownPanel.id !== "home" && shownPanel.id !== "settings"
  function pinnedInOrder(items: NavDestination[]): NavDestination[] {
    if (!pinnable) return []
    return items
      .filter((item) => pinOrder.has(item.to))
      .sort(
        (first, second) =>
          (pinOrder.get(first.to) ?? 0) - (pinOrder.get(second.to) ?? 0)
      )
  }
  function unpinnedItems(items: NavDestination[]): NavDestination[] {
    return pinnable ? items.filter((item) => !pinOrder.has(item.to)) : items
  }
  // The page on screen is what the palette's "Pin this page" pins, when it
  // is a page the sidebar can pin (not Home or Settings).
  const currentPinnablePage = visiblePanels
    .filter((panel) => panel.id !== "home" && panel.id !== "settings")
    .flatMap(panelDestinations)
    .filter(
      (item) =>
        canAccessDestination(item, role, capabilities) &&
        pathIsActive(pathname, item.to)
    )
    .sort((first, second) => second.to.length - first.to.length)[0]
  usePinTarget(
    currentPinnablePage
      ? {
          href: currentPinnablePage.to,
          label: t(currentPinnablePage.label),
          kind: "page",
        }
      : null,
    PIN_TARGET_PAGE
  )
  const pinnedPanelItems = pinnedInOrder(panelItems)
  const pinnedGroupItems = pinnedInOrder(groupItems)
  const listItems = unpinnedItems(panelItems)
  const foldItems = foldHidden ? [] : unpinnedItems(groupItems)
  // Pages still listed: the last of them cannot be hidden.
  const shownPageCount =
    panelItems.length + pinnedGroupItems.length + foldItems.length
  const pinnedHidden = canHideHere && memory.isRowHidden(groupRowId("pinned"))
  const recentHidden = canHideHere && memory.isRowHidden(groupRowId("recent"))
  // The Sell group stays while its page is open.
  const sellHidden =
    canHideHere &&
    memory.isRowHidden(groupRowId("sell")) &&
    !pathIsActive(pathname, "/sell")
  const hiddenEntries = [
    ...[...accessibleItems, ...accessibleGroupItems]
      .filter(pageHidden)
      .map((item) => ({ id: pageRowId(item.to), name: t(item.label) })),
    ...(shownPanel.id === "home"
      ? [
          pinnedHidden
            ? { id: groupRowId("pinned"), name: t("shell.pinned") }
            : null,
          recentHidden
            ? { id: groupRowId("recent"), name: t("shell.recent") }
            : null,
          sellHidden ? { id: groupRowId("sell"), name: t("shell.sell") } : null,
        ].filter((entry) => entry !== null)
      : []),
    ...(foldHidden && shownPanel.group
      ? [
          {
            id: groupRowId(shownPanel.group.id),
            name: t(shownPanel.group.label),
          },
        ]
      : []),
  ]
  const hasPinnedPages =
    pinnedPanelItems.length > 0 || pinnedGroupItems.length > 0
  const { groups: settingsGroups, visible: visibleSettingsSections } =
    useSettingsSections()
  // Profile, first under You for every role.
  const firstSettingsSection = visibleSettingsSections[0]?.value
  const railPanels = visiblePanels.filter((panel) => panel.id !== "settings")
  const settingsPanel = visiblePanels.find((panel) => panel.id === "settings")

  function closeMobile() {
    setOpenMobile(false)
  }

  function showPanel(panelId: PanelId) {
    setSelection({ pathname, panelId, picked: true })
  }

  function openSearch() {
    // Commit dismissal before opening another focus-trapping overlay.
    const returnFocus = isMobile
      ? document.querySelector<HTMLElement>('main [data-sidebar="trigger"]')
      : document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    flushSync(() => setOpenMobile(false))
    requestPaletteOpen(returnFocus)
  }

  const searchButton = (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={searchLabel}
            data-tour="search"
            onClick={openSearch}
          />
        }
      >
        <HugeiconsIcon icon={SearchIcon} strokeWidth={2} />
      </TooltipTrigger>
      <TooltipContent side={folded ? "inline-end" : "bottom"}>
        {searchLabel}
      </TooltipContent>
    </Tooltip>
  )

  const panelAction: {
    label: string
    onSelect: () => void
    warm?: boolean
    /** The rest of what this section can start, under the row's ▾. */
    menu?: ReactNode
  } | null =
    shownPanel.id === "home" || shownPanel.id === "sales"
      ? {
          label: t("shell.newSale"),
          warm: true,
          menu: (
            <SalesCreateItems
              canAddParty={can(user, "party_write")}
              onChosen={closeMobile}
            />
          ),
          onSelect: () => {
            openSale()
            closeMobile()
          },
        }
      : shownPanel.id === "purchasing" && books && can(user, "purchase_record")
        ? {
            label: t("shell.newPurchase"),
            onSelect: () => {
              closeMobile()
              void navigate({ to: "/purchases", search: { create: true } })
            },
          }
        : shownPanel.id === "inventory" && books && can(user, "catalog_write")
          ? {
              label: t("shell.addItem"),
              onSelect: () => {
                closeMobile()
                void navigate({ to: "/catalog", search: { create: true } })
              },
            }
          : shownPanel.id === "finance" && can(user, "customer_payment_record")
            ? {
                label: t("shell.takePayment"),
                onSelect: () => {
                  closeMobile()
                  void navigate({
                    to: "/money",
                    search: { task: "customer-payment", party: undefined },
                  })
                },
              }
            : null

  /** Hide is offered on every shown page but the open one and the last. */
  function canHidePage(item: NavDestination): boolean {
    return canHideHere && shownPageCount > 1 && !pathIsActive(pathname, item.to)
  }

  function renderPageButton(item: NavDestination) {
    const active = pathIsActive(pathname, item.to)
    const label = t(item.label)
    // Items reaching here are pages the person can open.
    const waiting = attention.has(item.to)
    return (
      <>
        <SidebarMenuButton
          render={<Link to={item.to} />}
          size="panel"
          tooltip={{ children: label, side: "inline-end" }}
          isActive={active}
          aria-current={active ? "page" : undefined}
          onClick={closeMobile}
        >
          <HugeiconsIcon
            icon={item.icon}
            strokeWidth={1.8}
            aria-hidden="true"
          />
          <span>
            {label}
            {waiting ? <AttentionText /> : null}
          </span>
        </SidebarMenuButton>
        {waiting ? <NavAttentionDot placement="row" /> : null}
      </>
    )
  }

  function pinnedPageRows(items: NavDestination[]): PinnedRow[] {
    return items.map((item) => ({
      href: item.to,
      label: t(item.label),
      icon: item.icon,
      button: renderPageButton(item),
      onHide: canHidePage(item)
        ? () => {
            if (sidebar.hide(pageRowId(item.to), t(item.label))) {
              focusHiddenMenu()
            }
          }
        : undefined,
    }))
  }

  function renderPageRow(item: NavDestination, pinnable: boolean) {
    const label = t(item.label)
    // The open page shows even when hidden, with Show in place of Hide.
    const showAgain =
      canHideHere &&
      memory.isRowHidden(pageRowId(item.to)) &&
      pathIsActive(pathname, item.to)
    const hideAction = canHidePage(item) || showAgain
    return (
      <SidebarMenuItem key={item.to}>
        {renderPageButton(item)}
        {pinnable ? (
          <SidebarMenuAction
            showOnHover
            aria-label={t("shell.pin", { label })}
            onClick={() => {
              if (pins.pin({ href: item.to, label, kind: "page" }) === "full")
                return
              // The row moves to Pinned; keep focus on its new action.
              focusPanelAction(t("shell.pinMenu", { label }))
            }}
          >
            <HugeiconsIcon
              icon={PinIcon}
              strokeWidth={1.8}
              aria-hidden="true"
            />
          </SidebarMenuAction>
        ) : null}
        {hideAction ? (
          <SidebarMenuAction
            showOnHover
            aria-label={
              showAgain
                ? t("shell.showRow", { name: label })
                : t("shell.hideRow", { name: label })
            }
            className={pinnable ? "end-8" : undefined}
            onClick={() => {
              if (showAgain) {
                sidebar.show(pageRowId(item.to))
                return
              }
              if (sidebar.hide(pageRowId(item.to), label)) focusHiddenMenu()
            }}
          >
            <HugeiconsIcon
              icon={showAgain ? ViewIcon : ViewOffIcon}
              strokeWidth={1.8}
              aria-hidden="true"
            />
          </SidebarMenuAction>
        ) : null}
      </SidebarMenuItem>
    )
  }

  function renderRailButton(panel: NavPanel) {
    if (panel.fullPage) return renderFullPageRailButton(panel)
    const waiting = panelNeedsAttention(panel)
    // A full page (Calendar) keeps the last section's rows beside it, but
    // the rail marks that page until another section is picked there.
    const selected =
      shownPanel.id === panel.id &&
      (selection.picked || !isFullPagePath(pathname))
    return (
      <SidebarMenuItem key={panel.id}>
        <SidebarMenuButton
          type="button"
          size="rail"
          isActive={selected}
          aria-pressed={selected}
          aria-controls="sidebar-panel"
          onClick={() => {
            showPanel(panel.id)
            if (panel.id === "home" && pathname !== "/") {
              closeMobile()
              void navigate({ to: "/" })
            }
            // Settings opens its first page (Profile) with the panel, so a
            // Settings page is always showing (owner decision, 13 Oct 2026).
            // On phones the panel in the sheet is the Settings list itself,
            // so it stays the way to pick a page.
            if (
              panel.id === "settings" &&
              !isMobile &&
              firstSettingsSection &&
              !pathname.startsWith("/settings/")
            ) {
              void navigate({
                to: "/settings/$section",
                params: { section: firstSettingsSection },
              })
            }
          }}
        >
          <HugeiconsIcon icon={panel.icon} strokeWidth={2} aria-hidden="true" />
          <span>
            {t(panel.label)}
            {waiting ? <AttentionText /> : null}
          </span>
        </SidebarMenuButton>
        {waiting ? <NavAttentionDot placement="rail" /> : null}
      </SidebarMenuItem>
    )
  }

  /** A rail icon that opens its page (Calendar) rather than a panel. */
  function renderFullPageRailButton(panel: NavPanel) {
    const destination = panel.items[0]
    const active = pathIsActive(pathname, destination.to)
    const waiting = panelNeedsAttention(panel)
    return (
      <SidebarMenuItem key={panel.id}>
        <SidebarMenuButton
          type="button"
          size="rail"
          isActive={active && !selection.picked}
          aria-current={active ? "page" : undefined}
          onClick={() => {
            closeMobile()
            if (active) setSelection({ ...selection, picked: false })
            else void navigate({ to: destination.to })
          }}
        >
          <HugeiconsIcon icon={panel.icon} strokeWidth={2} aria-hidden="true" />
          <span>
            {t(panel.label)}
            {waiting ? <AttentionText /> : null}
          </span>
        </SidebarMenuButton>
        {waiting ? <NavAttentionDot placement="rail" /> : null}
      </SidebarMenuItem>
    )
  }

  return (
    <>
      <Sidebar
        printHidden
        variant="frame"
        collapsible="icon"
        mobileWidth="19rem"
        side={rtl ? "right" : "left"}
        dir={rtl ? "rtl" : "ltr"}
      >
        <div className="flex size-full min-h-0 overflow-hidden">
          {/* The rail stays as it is open or closed: icon and name. The
              sidebar draws no lines of its own (owner direction, 5 Dec
              2026): its bands keep their rule's height, unseen. */}
          <div className="flex w-(--sidebar-rail-width) shrink-0 flex-col pb-2">
            <HeaderBand className="justify-center border-transparent">
              <SidebarTrigger />
            </HeaderBand>
            <nav
              aria-label={t("shell.sections")}
              className="flex min-h-0 flex-1 flex-col justify-between gap-2 pt-2"
              data-tour="sections"
            >
              <SidebarMenu className="items-center">
                {railPanels.map(renderRailButton)}
              </SidebarMenu>
              {settingsPanel ? (
                <SidebarMenu className="items-center">
                  {renderRailButton(settingsPanel)}
                </SidebarMenu>
              ) : null}
            </nav>
          </div>
          <div id="sidebar-panel" className="flex min-w-0 flex-1 flex-col">
            {/* The shop row lines up with the rail's toggle and each row
                below with a rail icon: 44px rows on a 48px step. Closed, the
                same rows show their icons alone. Search sits at the end of
                the shop row (owner direction, 9 Dec 2026): the rail already
                names the open section, so the panel shows no title row; the
                name stays for screen readers. Closed, search keeps its own
                row under the mark. */}
            <HeaderBand className="border-transparent px-2">
              <div className="min-w-0 flex-1">
                <SidebarShopMenu
                  role={role}
                  shopName={shopName}
                  logoSrc={shopLogo}
                  onNavigate={closeMobile}
                />
              </div>
              {folded ? null : searchButton}
            </HeaderBand>
            <SidebarHeader size="compact">
              <SidebarTitle id="sidebar-panel-title" className="sr-only">
                {t(shownPanel.label)}
              </SidebarTitle>
              {folded ? (
                <div className="flex h-11 items-center justify-center">
                  {searchButton}
                </div>
              ) : null}
              {panelAction ? (
                <SidebarMenu>
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      type="button"
                      size="panel"
                      tooltip={{
                        children: panelAction.label,
                        side: "inline-end",
                      }}
                      onPointerEnter={panelAction.warm ? warmSale : undefined}
                      onFocus={panelAction.warm ? warmSale : undefined}
                      onClick={panelAction.onSelect}
                    >
                      <HugeiconsIcon
                        icon={Add01Icon}
                        strokeWidth={2}
                        aria-hidden="true"
                      />
                      <span>{panelAction.label}</span>
                    </SidebarMenuButton>
                    {panelAction.menu ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <SidebarMenuAction
                              aria-label={t("shell.dock.create", {
                                section: t(shownPanel.label),
                              })}
                              onPointerEnter={
                                panelAction.warm ? warmSale : undefined
                              }
                            />
                          }
                        >
                          <HugeiconsIcon
                            icon={ArrowDown01Icon}
                            strokeWidth={2}
                            aria-hidden="true"
                          />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent
                          align={rtl ? "start" : "end"}
                          className="w-56"
                        >
                          {panelAction.menu}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : null}
                  </SidebarMenuItem>
                </SidebarMenu>
              ) : null}
            </SidebarHeader>
            <SidebarContent
              className="group-data-[collapsible=icon]:overflow-auto"
              onContextMenu={(event) => {
                // Empty background and headings only: a link row keeps the
                // browser's own menu (open in a new tab).
                const target = event.target
                if (!(target instanceof Element)) return
                if (target.closest("a[href]")) return
                if (
                  !target.closest('[data-sidebar="group-label"]') &&
                  target.closest("button, input, textarea, [role=menuitem]")
                )
                  return
                event.preventDefault()
                setContextAt({ x: event.clientX, y: event.clientY })
              }}
            >
              <nav aria-labelledby="sidebar-panel-title">
                {shownPanel.id === "settings" ? (
                  settingsGroups.map((group) => (
                    <SidebarGroup key={group.name} size="compact">
                      <PanelGroupLabel>
                        {t(SECTION_GROUP_LABELS[group.name])}
                      </PanelGroupLabel>
                      <SidebarGroupContent>
                        <SidebarMenu>
                          {group.sections.map((section) => {
                            const href = `/settings/${section.value}`
                            const active = pathname === href
                            return (
                              <SidebarMenuItem key={section.value}>
                                <SidebarMenuButton
                                  render={
                                    <Link
                                      to="/settings/$section"
                                      params={{ section: section.value }}
                                    />
                                  }
                                  size="panel"
                                  tooltip={{
                                    children: t(section.label),
                                    side: "inline-end",
                                  }}
                                  isActive={active}
                                  aria-current={active ? "page" : undefined}
                                  onClick={closeMobile}
                                >
                                  <HugeiconsIcon
                                    icon={section.icon}
                                    strokeWidth={1.8}
                                    aria-hidden="true"
                                  />
                                  <span>{t(section.label)}</span>
                                </SidebarMenuButton>
                              </SidebarMenuItem>
                            )
                          })}
                        </SidebarMenu>
                      </SidebarGroupContent>
                    </SidebarGroup>
                  ))
                ) : (
                  <>
                    {pinnedPanelItems.length > 0 ? (
                      <SidebarGroup size="compact">
                        <PanelGroupLabel>{t("shell.pinned")}</PanelGroupLabel>
                        <SidebarGroupContent>
                          <PinnedList rows={pinnedPageRows(pinnedPanelItems)} />
                        </SidebarGroupContent>
                      </SidebarGroup>
                    ) : null}
                    {shownPanel.group && pinnedGroupItems.length > 0 ? (
                      <SidebarGroup size="compact">
                        <PanelGroupLabel>
                          {t(shownPanel.group.pinnedLabel)}
                        </PanelGroupLabel>
                        <SidebarGroupContent>
                          <PinnedList rows={pinnedPageRows(pinnedGroupItems)} />
                        </SidebarGroupContent>
                      </SidebarGroup>
                    ) : null}
                    <SidebarGroup size="compact">
                      {hasPinnedPages && listItems.length > 0 ? (
                        <PanelGroupLabel>{t("shell.pages")}</PanelGroupLabel>
                      ) : null}
                      <SidebarGroupContent>
                        <SidebarMenu>
                          {listItems.map((item) =>
                            renderPageRow(item, pinnable)
                          )}
                        </SidebarMenu>
                      </SidebarGroupContent>
                    </SidebarGroup>
                    {shownPanel.group && foldItems.length > 0 ? (
                      <FoldingGroup
                        label={t(shownPanel.group.label)}
                        open={stockOpen}
                        onOpenChange={setStockOpen}
                        action={
                          <GroupMenu
                            groupId={shownPanel.group.id}
                            name={t(shownPanel.group.label)}
                            canHide={
                              canHideHere &&
                              panelItems.length + pinnedGroupItems.length > 0
                            }
                          />
                        }
                      >
                        <SidebarMenu>
                          {foldItems.map((item) => renderPageRow(item, true))}
                        </SidebarMenu>
                      </FoldingGroup>
                    ) : null}
                    {shownPanel.id === "home" ? (
                      <>
                        <SellPanelGroup
                          servicesOn={Boolean(capabilities?.immediate_services)}
                          canArrange={can(user, "catalog_write")}
                          canAddBrand={
                            (user?.role === "owner" ||
                              user?.role === "accountant") &&
                            can(user, "catalog_write")
                          }
                          canAddTag={
                            can(user, "catalog_write") &&
                            can(user, "schema_manage")
                          }
                          hidden={sellHidden}
                          onNavigate={closeMobile}
                        />
                        {pinnedHidden ? null : (
                          <SidebarGroup size="compact">
                            <PanelGroupLabel>
                              {t("shell.pinned")}
                            </PanelGroupLabel>
                            <GroupMenu
                              groupId="pinned"
                              name={t("shell.pinned")}
                            />
                            <SidebarGroupContent>
                              {homePins.length > 0 ? (
                                <PinnedList
                                  rows={homePinnedEntries.map((entry) => ({
                                    href: entry.href,
                                    label: navMemoryLabel(entry, t),
                                    icon: navMemoryIcon(entry),
                                    rename:
                                      entry.kind === "page"
                                        ? undefined
                                        : {
                                            name: entry.label,
                                            current: pinLabel(entry),
                                          },
                                    button: <NavMemoryButton entry={entry} />,
                                  }))}
                                  after={
                                    homePins.length > HOME_PINS_SHOWN ? (
                                      <SidebarMenuItem>
                                        <SidebarMenuButton
                                          type="button"
                                          size="panel"
                                          tooltip={{
                                            children: allPinsShown
                                              ? t("shell.pinShowFewer")
                                              : t("shell.pinShowAll", {
                                                  count: homePins.length,
                                                }),
                                            side: "inline-end",
                                          }}
                                          aria-expanded={allPinsShown}
                                          onClick={() =>
                                            setAllPinsShown((shown) => !shown)
                                          }
                                        >
                                          <HugeiconsIcon
                                            icon={MoreHorizontalIcon}
                                            strokeWidth={1.8}
                                            aria-hidden="true"
                                          />
                                          <span>
                                            {allPinsShown
                                              ? t("shell.pinShowFewer")
                                              : t("shell.pinShowAll", {
                                                  count: homePins.length,
                                                })}
                                          </span>
                                        </SidebarMenuButton>
                                      </SidebarMenuItem>
                                    ) : null
                                  }
                                />
                              ) : (
                                <p className="flex min-h-11 items-center px-3 text-xs text-sidebar-foreground group-data-[collapsible=icon]:hidden">
                                  {t("shell.pinnedEmpty")}
                                </p>
                              )}
                            </SidebarGroupContent>
                          </SidebarGroup>
                        )}
                        {/* A run of look-alike icons would say nothing closed. */}
                        {folded || recentHidden ? null : (
                          <FoldingGroup
                            label={t("shell.recent")}
                            open={recentOpen}
                            onOpenChange={(open) =>
                              memory.setGroupOpen("recent", open)
                            }
                            action={
                              <GroupMenu
                                groupId="recent"
                                name={t("shell.recent")}
                              >
                                {memory.recent.length > 0 ? (
                                  <DropdownMenuItem
                                    onClick={() => {
                                      const cleared = memory.clearRecent()
                                      showUndoToast(
                                        t("shell.recentCleared"),
                                        () => memory.restoreRecent(cleared),
                                        t
                                      )
                                    }}
                                  >
                                    <HugeiconsIcon
                                      icon={Cancel01Icon}
                                      strokeWidth={1.8}
                                      aria-hidden="true"
                                    />
                                    {t("shell.recentClear")}
                                  </DropdownMenuItem>
                                ) : null}
                              </GroupMenu>
                            }
                          >
                            {memory.recent.length > 0 ? (
                              <SidebarMenu>
                                {memory.recent.map((entry) => (
                                  <NavMemoryRow
                                    key={entry.href}
                                    entry={entry}
                                  />
                                ))}
                              </SidebarMenu>
                            ) : (
                              <p className="flex min-h-11 items-center px-3 text-xs text-sidebar-foreground group-data-[collapsible=icon]:hidden">
                                {t("shell.recentEmpty")}
                              </p>
                            )}
                          </FoldingGroup>
                        )}
                      </>
                    ) : null}
                    {canHideHere ? (
                      <SidebarHiddenMenu
                        entries={hiddenEntries}
                        includeSell={shownPanel.id === "home" && !sellHidden}
                        canArrange={can(user, "catalog_write")}
                      />
                    ) : null}
                  </>
                )}
              </nav>
            </SidebarContent>
            <SidebarContextMenu
              at={contextAt}
              onClose={() => setContextAt(null)}
            />
            <SidebarFooter data-tour="account">
              <SidebarAccountMenu
                userId={userId}
                name={username}
                detail={email || t(ROLE_LABELS[role])}
                onNavigate={closeMobile}
                onSignOut={onSignOut}
              />
            </SidebarFooter>
          </div>
        </div>
        {isMobile ? null : <SidebarRail />}
      </Sidebar>
      {/* Outside the sidebar so it outlives the phone sheet closing. */}
      <Suspense fallback={null}>
        <GettingStartedGuide
          open={guideOpen}
          onOpenChange={setGuideOpen}
          role={role}
          capabilities={capabilities}
        />
      </Suspense>
    </>
  )
}

function SkipLink() {
  const t = useT()
  return (
    <a
      href="#main"
      className="sr-only focus:not-sr-only focus:absolute focus:start-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground"
    >
      {t("shell.skipToMain")}
    </a>
  )
}

function MobileSectionDock({
  section,
  items,
  pathname,
  role,
  rtl,
}: {
  section: DockSection
  items: NavDestination[]
  pathname: string
  role: Role
  rtl: boolean
}) {
  const t = useT()
  const { warmSale } = useNewSale()
  const { isMobile } = useSidebar()
  const navigate = useNavigate()
  const isSales = section === "sales"
  const isFinance = section === "finance"
  const isInventory = section === "inventory"
  const sectionLabel = t(
    isSales
      ? "nav.sales"
      : isFinance
        ? "nav.money"
        : isInventory
          ? "nav.inventory"
          : "nav.purchasing"
  )
  // The person's own order and More (9 Dec 2026), kept on this device.
  const memory = useNavMemory()
  const savedLayout = memory.dockLayout(section)
  const hiddenByDefault = (item: NavDestination) =>
    isInventory && !INVENTORY_PRIMARY_PATHS.has(item.to)
  const [arranging, setArranging] = useState(false)
  const arrangeItem = (
    <DropdownMenuGroup>
      <DropdownMenuItem onClick={() => setArranging(true)}>
        <HugeiconsIcon
          icon={DragDropVerticalIcon}
          strokeWidth={1.8}
          aria-hidden="true"
        />
        {t("shell.dock.arrange")}
      </DropdownMenuItem>
    </DropdownMenuGroup>
  )
  const { user } = useAuth()
  const financeActions = MONEY_ACTIONS.filter(
    (action) =>
      action.id in FINANCE_QUICK_ACTION_LABELS &&
      (!action.requiresBooks || canRole(role, BOOKS_ROLES)) &&
      (!action.permission || can(user, action.permission))
  )
  const canAddCatalogItem = can(user, "catalog_write")
  const canManageStock = can(user, "stock_manage")
  const inventoryCreate =
    canRole(role, BOOKS_ROLES) &&
    (canAddCatalogItem || canManageStock || role === "owner")
  // Purchases, purchase orders and trade-ins all record a purchase; Suppliers
  // adds through Add supplier instead.
  const purchasingCreateItems = can(user, "purchase_record")
    ? items.filter((item) => item.to !== "/suppliers")
    : []
  // Adding a contact follows the per-person contacts permission.
  const canAddParty = can(user, "party_write")
  const canAddSupplier =
    canAddParty && items.some((item) => item.to === "/suppliers")
  const hasCreate = isSales
    ? true
    : isFinance
      ? financeActions.length > 0 || canRole(role, BOOKS_ROLES)
      : isInventory
        ? inventoryCreate
        : purchasingCreateItems.length > 0 || canAddSupplier
  // Arrange tabs sits in More, else in the + menu; a dock without a + keeps
  // More for it from three tabs. Two tabs keep their default order.
  const dock = arrangeDockTabs(items, savedLayout, hiddenByDefault, {
    alwaysMore: !hasCreate && items.length > 2,
  })
  const primaryItems = dock.shown
  const overflowItems = dock.more
  const showMore = dock.showMore
  const overflowActive = overflowItems.some((item) =>
    pathIsActive(pathname, item.to)
  )
  // Quiet dots on the tabs (and More) whose page has something waiting.
  const attention = useNavAttention()
  const overflowWaiting = overflowItems.some((item) => attention.has(item.to))
  const arrangeInCreate = showMore ? null : arrangeItem

  const dockShown = isMobile && dockVisible(section, items, pathname)
  if (!dockShown) {
    // The arrange drawer belongs to the dock: leaving it (a desktop width, a
    // page without it) closes the drawer, so it does not reopen on return.
    if (arranging) setArranging(false)
    return null
  }

  return (
    <div
      // `mobile-section-dock` is the hook the page's task action bar stacks
      // against (mobile-section-dock.css).
      className="mobile-section-dock no-print pointer-events-none fixed inset-x-0 bottom-[calc(0.875rem+env(safe-area-inset-bottom))] z-40 mx-auto flex w-[min(390px,calc(100vw-24px))] items-center gap-2.5 *:pointer-events-auto data-[count=1]:w-[min(225px,calc(100vw-24px))] data-[count=2]:w-[min(300px,calc(100vw-24px))] md:hidden"
      data-section={section}
      data-count={primaryItems.length + (showMore ? 1 : 0)}
    >
      <nav
        aria-label={t("shell.dock.pages", { section: sectionLabel })}
        className="flex h-15 min-w-0 flex-1 items-stretch gap-0.5 rounded-full dock-surface p-0.75"
      >
        {primaryItems.map((item) => {
          const active = pathIsActive(pathname, item.to)
          const waiting = attention.has(item.to)
          return (
            <Button
              key={item.to}
              variant="dock-tab"
              size="dock-tab"
              render={<Link to={item.to} />}
              aria-label={
                waiting
                  ? `${t(item.label)}, ${t("shell.needsAttention")}`
                  : t(item.label)
              }
              aria-current={active ? "page" : undefined}
            >
              <span className="relative flex">
                <HugeiconsIcon
                  icon={item.icon}
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
                {waiting ? <NavAttentionDot placement="dock" /> : null}
              </span>
              <span aria-hidden="true" className="max-w-full truncate">
                {item.to === "/purchase-orders" ? (
                  // Four tabs, or a very narrow phone, leave Purchase orders
                  // too little room: it reads Orders.
                  <>
                    <span className="in-data-[count=4]:hidden max-[350px]:hidden">
                      {t(item.label)}
                    </span>
                    <span className="hidden in-data-[count=4]:inline max-[350px]:inline">
                      {t("nav.purchaseOrdersShort")}
                    </span>
                  </>
                ) : (
                  t(item.label)
                )}
              </span>
            </Button>
          )
        })}
        {showMore ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="dock-tab"
                  size="dock-tab"
                  aria-label={
                    t("shell.dock.moreSection", { section: sectionLabel }) +
                    (overflowWaiting ? `, ${t("shell.needsAttention")}` : "")
                  }
                  aria-current={overflowActive ? "page" : undefined}
                />
              }
            >
              <span className="relative flex">
                <HugeiconsIcon
                  icon={MoreHorizontalIcon}
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
                {overflowWaiting ? <NavAttentionDot placement="dock" /> : null}
              </span>
              <span aria-hidden="true" className="max-w-full truncate">
                {t("shell.dock.more")}
              </span>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align={rtl ? "start" : "end"}
              side="top"
              sideOffset={12}
              className="w-56"
            >
              {overflowItems.length > 0 ? (
                <DropdownMenuGroup>
                  {overflowItems.map((item) => (
                    <DropdownMenuItem
                      key={item.to}
                      variant="navigation"
                      aria-current={
                        pathIsActive(pathname, item.to) ? "page" : undefined
                      }
                      render={<Link to={item.to} />}
                    >
                      <HugeiconsIcon
                        icon={item.icon}
                        strokeWidth={1.8}
                        aria-hidden="true"
                      />
                      {t(item.label)}
                      {attention.has(item.to) ? (
                        <>
                          <AttentionText />
                          <NavAttentionDot placement="menu" />
                        </>
                      ) : null}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              ) : null}
              {arrangeItem}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </nav>
      <DockArrangeDrawer
        open={arranging}
        onOpenChange={setArranging}
        title={t("shell.dock.arrangeTitle", { section: sectionLabel })}
        tabs={dock.tabs}
        onChange={(layout) => memory.setDockLayout(section, layout)}
      />
      {isSales ? (
        <DockCreateMenu
          label={t("shell.dock.create", { section: t("nav.sales") })}
          rtl={rtl}
          onWarm={warmSale}
        >
          <SalesCreateItems canAddParty={canAddParty} />
          {arrangeInCreate}
        </DockCreateMenu>
      ) : isFinance ? (
        financeActions.length === 0 && !canRole(role, BOOKS_ROLES) ? null : (
          <DockCreateMenu
            label={t("shell.dock.create", { section: t("nav.money") })}
            rtl={rtl}
            menuClassName="w-64"
          >
            <DropdownMenuGroup>
              {financeActions.map((action) => (
                <DropdownMenuItem
                  key={action.id}
                  onClick={() =>
                    void navigate({
                      to: "/money",
                      search: { task: action.id, party: undefined },
                    })
                  }
                >
                  <HugeiconsIcon
                    icon={action.icon}
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                  {t(FINANCE_QUICK_ACTION_LABELS[action.id] ?? "nav.money")}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
            {canRole(role, BOOKS_ROLES) ? (
              <DropdownMenuGroup>
                <DropdownMenuItem
                  onClick={() =>
                    void navigate({
                      to: "/accounting",
                      search: { task: "new-period" },
                    })
                  }
                >
                  <HugeiconsIcon
                    icon={Invoice01Icon}
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                  {t("shell.newPeriod")}
                </DropdownMenuItem>
              </DropdownMenuGroup>
            ) : null}
            {arrangeInCreate}
          </DockCreateMenu>
        )
      ) : isInventory ? (
        inventoryCreate ? (
          <DockCreateMenu
            label={t("shell.dock.create", { section: t("nav.inventory") })}
            rtl={rtl}
          >
            <DropdownMenuGroup>
              {canAddCatalogItem ? (
                <DropdownMenuItem
                  onClick={() =>
                    void navigate({
                      to: "/catalog",
                      search: { create: true },
                    })
                  }
                >
                  <HugeiconsIcon icon={GridViewIcon} aria-hidden="true" />
                  {t("shell.addCatalogItem")}
                </DropdownMenuItem>
              ) : null}
              {canManageStock ? (
                <DropdownMenuItem
                  onClick={() =>
                    void navigate({
                      to: "/stocktakes",
                      search: { create: true },
                    })
                  }
                >
                  <HugeiconsIcon icon={Task01Icon} aria-hidden="true" />
                  {t("shell.startStockCount")}
                </DropdownMenuItem>
              ) : null}
              {role === "owner" ? (
                <DropdownMenuItem
                  onClick={() =>
                    void navigate({
                      to: "/adjustments",
                      search: { create: true },
                    })
                  }
                >
                  <HugeiconsIcon icon={Settings02Icon} aria-hidden="true" />
                  {t("shell.newStockCorrection")}
                </DropdownMenuItem>
              ) : null}
              {canManageStock ? (
                <DropdownMenuItem
                  onClick={() =>
                    void navigate({
                      to: "/transfers",
                      search: { create: true },
                    })
                  }
                >
                  <HugeiconsIcon
                    icon={DeliveryReturn01Icon}
                    aria-hidden="true"
                  />
                  {t("shell.newTransfer")}
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuGroup>
            {arrangeInCreate}
          </DockCreateMenu>
        ) : null
      ) : purchasingCreateItems.length === 0 && !canAddSupplier ? null : (
        <DockCreateMenu
          label={t("shell.dock.create", { section: t("nav.purchasing") })}
          rtl={rtl}
        >
          <DropdownMenuGroup>
            {purchasingCreateItems.map((item) => (
              <DropdownMenuItem
                key={item.to}
                onClick={() => {
                  if (item.to === "/purchases") {
                    void navigate({
                      to: "/purchases",
                      search: { create: true },
                    })
                  } else if (item.to === "/purchase-orders") {
                    void navigate({
                      to: "/purchase-orders",
                      search: { create: true },
                    })
                  } else {
                    void navigate({
                      to: "/trade-ins",
                      search: { create: true },
                    })
                  }
                }}
              >
                <HugeiconsIcon
                  icon={item.icon}
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
                {t(
                  item.to === "/purchase-orders"
                    ? "shell.newPurchaseOrder"
                    : item.to === "/purchases"
                      ? "shell.newPurchase"
                      : "shell.startTradeIn"
                )}
              </DropdownMenuItem>
            ))}
            {canAddSupplier ? (
              <DropdownMenuItem
                onClick={() =>
                  void navigate({
                    to: "/suppliers",
                    search: { create: true },
                  })
                }
              >
                <HugeiconsIcon
                  icon={DeliveryTruck01Icon}
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
                {t("shell.addSupplier")}
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>
          {arrangeInCreate}
        </DockCreateMenu>
      )}
    </div>
  )
}

/** The dock's round + button and the menu of what it creates. */
/**
 * What Sales can start, for the phone dock's + and the sidebar's New ▾, so
 * the two lists never drift apart.
 */
function SalesCreateItems({
  canAddParty,
  onChosen,
}: {
  canAddParty: boolean
  /** Runs after a choice, as closing the phone sheet. */
  onChosen?: () => void
}) {
  const t = useT()
  const navigate = useNavigate()
  const { openSale } = useNewSale()
  const choose = (go: () => void) => () => {
    go()
    onChosen?.()
  }
  return (
    <DropdownMenuGroup>
      <DropdownMenuItem onClick={choose(() => openSale())}>
        <HugeiconsIcon
          icon={ShoppingCart01Icon}
          strokeWidth={1.8}
          aria-hidden="true"
        />
        {t("shell.newSale")}
      </DropdownMenuItem>
      <DropdownMenuItem onClick={choose(() => void navigate(newInvoiceLink()))}>
        <HugeiconsIcon
          icon={Invoice01Icon}
          strokeWidth={1.8}
          aria-hidden="true"
        />
        {t("shell.newInvoice")}
      </DropdownMenuItem>
      <DropdownMenuItem
        onClick={choose(() => void navigate({ to: "/quotes/new", search: {} }))}
      >
        <HugeiconsIcon
          icon={FileDollarIcon}
          strokeWidth={1.8}
          aria-hidden="true"
        />
        {t("shell.newQuote")}
      </DropdownMenuItem>
      {canAddParty ? (
        <DropdownMenuItem
          onClick={choose(
            () => void navigate({ to: "/customers", search: { create: true } })
          )}
        >
          <HugeiconsIcon
            icon={UserGroupIcon}
            strokeWidth={1.8}
            aria-hidden="true"
          />
          {t("shell.addCustomer")}
        </DropdownMenuItem>
      ) : null}
    </DropdownMenuGroup>
  )
}

/**
 * Arranges a section's phone dock (9 Dec 2026): move tabs up and down, and
 * move them into More or back. Changes save on this device as they are
 * made; Reset returns the section's default dock.
 */
function DockArrangeDrawer({
  open,
  onOpenChange,
  title,
  tabs,
  onChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  tabs: DockTab<NavDestination>[]
  onChange: (layout: DockLayout | null) => void
}) {
  const t = useT()
  const visibleCount = tabs.filter((tab) => !tab.hidden).length
  const save = (next: DockTab<NavDestination>[]) =>
    onChange({
      order: next.map((tab) => tab.item.to),
      hidden: next.filter((tab) => tab.hidden).map((tab) => tab.item.to),
    })
  const move = (index: number, step: -1 | 1) => {
    const target = index + step
    if (target < 0 || target >= tabs.length) return
    const next = [...tabs]
    ;[next[index], next[target]] = [next[target]!, next[index]!]
    save(next)
  }
  const toggle = (index: number) =>
    save(
      tabs.map((tab, place) =>
        place === index ? { ...tab, hidden: !tab.hidden } : tab
      )
    )

  return (
    <Drawer open={open} onOpenChange={onOpenChange} showSwipeHandle>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>{title}</DrawerTitle>
          <DrawerDescription>
            {visibleCount <= 1
              ? t("shell.dock.lastTab")
              : t("shell.dock.arrangeHint")}
          </DrawerDescription>
        </DrawerHeader>
        <ul className="flex min-h-0 flex-col gap-0.5 overflow-y-auto px-2 py-3">
          {tabs.map((tab, index) => {
            const label = t(tab.item.label)
            const lastShown = !tab.hidden && visibleCount <= 1
            return (
              <li
                key={tab.item.to}
                data-dock-tab={tab.item.to}
                className="flex min-h-11 items-center gap-3 rounded-lg ps-3 pe-1"
              >
                <HugeiconsIcon
                  icon={tab.item.icon}
                  strokeWidth={1.8}
                  aria-hidden="true"
                  className={cn(
                    "size-4 shrink-0",
                    tab.inMore && "text-muted-foreground"
                  )}
                />
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate text-sm",
                    tab.inMore && "text-muted-foreground"
                  )}
                >
                  {label}
                </span>
                {tab.inMore ? (
                  <Badge variant="outline">{t("shell.dock.inMore")}</Badge>
                ) : null}
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={index === 0}
                  aria-label={`${t("shell.sellMoveUp")}: ${label}`}
                  onClick={() => move(index, -1)}
                >
                  <HugeiconsIcon
                    icon={ArrowUp01Icon}
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={index === tabs.length - 1}
                  aria-label={`${t("shell.sellMoveDown")}: ${label}`}
                  onClick={() => move(index, 1)}
                >
                  <HugeiconsIcon
                    icon={ArrowDown01Icon}
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={lastShown}
                  aria-label={`${t(
                    tab.hidden ? "shell.dock.showTab" : "shell.dock.hideTab"
                  )}: ${label}`}
                  onClick={() => toggle(index)}
                >
                  <HugeiconsIcon
                    icon={tab.hidden ? ViewOffIcon : ViewIcon}
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                </Button>
              </li>
            )
          })}
        </ul>
        <DrawerFooter className="flex-row justify-between">
          <Button variant="ghost" onClick={() => onChange(null)}>
            {t("shell.dock.reset")}
          </Button>
          <Button onClick={() => onOpenChange(false)}>
            {t("shell.dock.done")}
          </Button>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  )
}

function DockCreateMenu({
  label,
  rtl,
  onWarm,
  menuClassName = "w-56",
  children,
}: {
  label: string
  rtl: boolean
  /** Starts loading what the first choice opens, on hover and focus. */
  onWarm?: () => void
  menuClassName?: string
  children: ReactNode
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="dock-create"
            size="dock-create"
            aria-label={label}
            onPointerEnter={onWarm}
            onFocus={onWarm}
          />
        }
      >
        <HugeiconsIcon icon={Add01Icon} strokeWidth={2} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={rtl ? "start" : "end"}
        side="top"
        sideOffset={12}
        className={menuClassName}
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function AppShell({ children }: { children: ReactNode }) {
  const t = useT()
  const { direction } = useDirectionSetting()
  const { resolvedTheme, setTheme } = useTheme()
  const { preferences, setPreferences } = useAppearance()
  const { user, isLoading: sessionLoading, isError: sessionError } = useAuth()
  // A shop waiting for approval, or a person who still has to create their
  // first password, has no settings to read yet.
  const settings = useQuery({
    ...settingsQueryOptions(),
    enabled:
      Boolean(user) && !waitingForAccess(user) && !needsFirstPassword(user),
  })
  const { signOut } = useSignOut({ leaveOnFailure: false })
  const pathname = useRouterState({
    // The destination URL can change before its loader replaces the Outlet.
    // Keep workspace providers with the route that is still being rendered.
    select: (state) =>
      state.matches.at(-1)?.pathname ?? state.location.pathname,
  })
  const hasPermissionGatedPageHeader =
    user !== null &&
    ((canRole(user.role, BOOKS_ROLES) &&
      BOOKS_WORKSPACE_HEADER_PATHS.has(pathname)) ||
      (user.role === "owner" && pathname === "/adjustments"))
  // The Calendar fills the window: its own toolbar is the header (with the
  // phone menu button), the panel folds to the rail and the page has no padding.
  const fullPage = isFullPagePath(pathname)
  const hasMobilePageHeader =
    fullPage ||
    pathname === "/" ||
    pathname === "/dashboard" ||
    pathname === "/sell" ||
    pathname === "/invoices" ||
    pathname.startsWith("/invoices/") ||
    pathname === "/quotes" ||
    pathname.startsWith("/quotes/") ||
    pathname === "/money" ||
    pathname === "/kitchen" ||
    pathname === "/accounting" ||
    pathname === "/reports" ||
    pathname === "/lots" ||
    pathname === "/settings" ||
    pathname.startsWith("/settings/") ||
    pathname === "/trade-ins" ||
    pathname === "/check" ||
    pathname.startsWith("/documents/") ||
    pathname.startsWith("/devices/") ||
    pathname === "/customers" ||
    pathname.startsWith("/customers/") ||
    pathname === "/suppliers" ||
    pathname.startsWith("/suppliers/") ||
    pathname === "/catalog" ||
    pathname === "/devices" ||
    pathname === "/warranties" ||
    hasPermissionGatedPageHeader
  const rtl = direction === "rtl"
  const dark = resolvedTheme === "dark"
  const capabilities = settings.data?.capabilities
  const salesItems = dockDestinations("sales", user?.role, capabilities)
  const purchasingItems = dockDestinations(
    "purchasing",
    user?.role,
    capabilities
  )
  const inventoryItems = dockDestinations("inventory", user?.role, capabilities)
  const financeItems = dockDestinations("finance", user?.role, capabilities)
  const hasMobileDock =
    dockVisible("sales", salesItems, pathname) ||
    dockVisible("purchasing", purchasingItems, pathname) ||
    dockVisible("inventory", inventoryItems, pathname) ||
    dockVisible("finance", financeItems, pathname)
  const pageRef = useRef<HTMLElement>(null)
  usePageArrival(pageRef, pathname)

  const chrome = {
    dark,
    language: preferences.language,
    onLanguage: (language: AppearanceLanguage) =>
      setPreferences((current) => ({ ...current, language })),
    onTheme: () => setTheme(dark ? "light" : "dark"),
  }

  return (
    <TooltipProvider>
      {(pathname === "/" && !user && !sessionLoading) ||
      isStandalonePublicPage(pathname) ||
      isConsolePage(pathname) ? (
        // Signed-out `/` is the public landing page. It brings its own header
        // and `<main id="main">`; waiting for the session check keeps it from
        // flashing over Home while a signed-in session is confirmed. The
        // privacy and terms pages do the same for everyone, and so does the
        // Console, a separate app with its own accounts and guard.
        <div className="min-h-svh bg-background text-foreground">
          <SkipLink />
          {children}
        </div>
      ) : isPublicEntry(pathname) ||
        (pathname === "/onboarding" && Boolean(user)) ? (
        <div className="min-h-svh bg-background text-foreground">
          <SkipLink />
          <main id="main" tabIndex={-1}>
            {children}
          </main>
        </div>
      ) : user ? (
        <SaleWorkspaceProvider separateMount>
          <RecordPeekProvider>
            <SkipLink />
            <AppFrame
              width="20rem"
              resizable
              closedWidth="var(--sidebar-closed-width)"
              sidebar={
                <AppSidebar
                  role={user.role}
                  rtl={rtl}
                  userId={user.id}
                  username={
                    user.identity?.display_name?.trim() || user.username
                  }
                  email={user.identity?.email}
                  shopName={settings.data?.shop_name}
                  shopLogo={settings.data ? savedLogoSrc(settings.data) : null}
                  capabilities={settings.data?.capabilities}
                  onSignOut={signOut}
                />
              }
              insetVariant={hasMobileDock ? "mobile-dock" : "default"}
              insetOverflow={hasMobilePageHeader ? "clip" : "hidden"}
              mainRef={pageRef}
              panelHidden={fullPage}
              mainClassName={
                fullPage
                  ? "p-0 sm:p-0 xl:p-0"
                  : hasMobileDock
                    ? "max-md:pb-32"
                    : undefined
              }
              after={
                <>
                  <MobileSectionDock
                    section="sales"
                    items={salesItems}
                    pathname={pathname}
                    role={user.role}
                    rtl={rtl}
                  />
                  <MobileSectionDock
                    section="purchasing"
                    items={purchasingItems}
                    pathname={pathname}
                    role={user.role}
                    rtl={rtl}
                  />
                  <MobileSectionDock
                    section="finance"
                    items={financeItems}
                    pathname={pathname}
                    role={user.role}
                    rtl={rtl}
                  />
                  <MobileSectionDock
                    section="inventory"
                    items={inventoryItems}
                    pathname={pathname}
                    role={user.role}
                    rtl={rtl}
                  />
                  <CommandPaletteMount />
                  <OnboardingHost
                    name={
                      user.identity?.display_name?.trim().split(/\s+/)[0] ||
                      user.username
                    }
                    role={user.role}
                  />
                </>
              }
            >
              <SidebarTrigger
                printHidden
                data-tour="menu"
                className={`mb-4 md:hidden ${hasMobilePageHeader ? "max-md:hidden" : ""}`}
              />
              <ShopNoticesBar />
              {children}
              {/* The sale keeps its state here and draws on the Sell page;
                  inside the frame, so its page sees the sidebar. */}
              <SaleWorkspaceMount />
            </AppFrame>
          </RecordPeekProvider>
        </SaleWorkspaceProvider>
      ) : (
        <div className="flex min-h-svh flex-col bg-background text-foreground">
          <SkipLink />
          <header className="no-print border-b border-border">
            <div className="flex items-center gap-2 px-4 py-3">
              <p className="font-heading text-sm font-medium">Khanect Kawave</p>
              <Badge variant="outline">{t("shell.signIn")}</Badge>
              <ChromeControls {...chrome} />
            </div>
          </header>
          <main
            id="main"
            tabIndex={-1}
            className="mx-auto w-full max-w-7xl min-w-0 flex-1 px-4 py-6 sm:py-8"
          >
            <SessionAccessGate
              userPresent={false}
              isLoading={sessionLoading}
              isError={sessionError}
            >
              {children}
            </SessionAccessGate>
          </main>
        </div>
      )}
    </TooltipProvider>
  )
}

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
import { SaleWorkspaceProvider } from "@/features/sell/sale-workspace-provider"
import type { GettingStartedGuide as LoadedGuide } from "@/components/getting-started-guide"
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
import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate, useRouterState } from "@tanstack/react-router"
import {
  Analytics01Icon,
  Add01Icon,
  ArrowDown01Icon,
  Calendar03Icon,
  CardExchange01Icon,
  DeliveryReturn01Icon,
  GridViewIcon,
  Home01Icon,
  FileDollarIcon,
  Invoice01Icon,
  Money01Icon,
  MoreHorizontalIcon,
  Package01Icon,
  PackageReceive01Icon,
  PinIcon,
  PinOffIcon,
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
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { useTheme } from "@/components/theme-provider"
import { Badge } from "@/components/ui/badge"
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
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { requestPaletteOpen } from "@/components/command-palette/palette-bus"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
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
} from "@/components/ui/sidebar"
import { TooltipProvider } from "@/components/ui/tooltip"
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
import { useNavMemory, type NavMemoryEntry } from "@/components/nav-memory"
import { AppFrame } from "@/components/app-frame"
import { RecordPeekProvider } from "@/components/record-peek"
import { recordPeekTarget, useRecordPeek } from "@/components/record-peek-model"
import { ShopNoticesBar } from "@/components/shop-notices"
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
  | "/calendar"
  | "/sell"
  | "/invoices"
  | "/quotes"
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
    items: [{ to: "/", label: "nav.home", icon: Home01Icon, roles: ALL_ROLES }],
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

/** Focuses a panel row action by its label once the panel re-renders. */
function focusPanelAction(label: string) {
  requestAnimationFrame(() => {
    document
      .querySelector<HTMLElement>(`#sidebar-panel [aria-label="${label}"]`)
      ?.focus()
  })
}

/** A pinned page shows its name in the current language. */
function navMemoryLabel(entry: NavMemoryEntry, t: Translate): string {
  if (entry.kind !== "page") return entry.label
  const path = entry.href.split("?")[0]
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
    default: {
      const path = entry.href.split("?")[0]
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
      capabilities?.[destination.capability] !== false)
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

/** A pinned or recent record; opens through the router on a plain click. */
function NavMemoryRow({
  entry,
  action,
}: {
  entry: NavMemoryEntry
  action: ReactNode
}) {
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
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        render={<a href={entry.href} />}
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
        <span dir="auto">{navMemoryLabel(entry, t)}</span>
      </SidebarMenuButton>
      {action}
    </SidebarMenuItem>
  )
}

/** A heading that folds its rows in place, like Recent or Stock. */
function FoldingGroup({
  label,
  open,
  onOpenChange,
  children,
}: {
  label: string
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
}) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <SidebarGroup size="compact">
        <SidebarGroupLabel render={<CollapsibleTrigger />}>
          {label}
          <HugeiconsIcon
            icon={ArrowDown01Icon}
            strokeWidth={2}
            aria-hidden="true"
            className={`ms-1 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
          />
        </SidebarGroupLabel>
        <CollapsibleContent>
          <SidebarGroupContent>{children}</SidebarGroupContent>
        </CollapsibleContent>
      </SidebarGroup>
    </Collapsible>
  )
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
  const { isMobile, setOpenMobile, setOpen, state } = useSidebar()
  const { openSale, warmSale } = useNewSale()
  const t = useT()
  const navigate = useNavigate()
  const memory = useNavMemory()
  const [guideOpen, setGuideOpen] = useState(false)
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
  })
  // The fold opens when a route lands inside it but stays closable there.
  const [stockOpen, setStockOpen] = useState(routeInGroup)
  // A page outside every panel (a document) keeps the panel that opened it.
  if (selection.pathname !== pathname) {
    setSelection({ pathname, panelId: routePanelId ?? selection.panelId })
    if (routeInGroup) setStockOpen(true)
  }
  const shownPanelId =
    selection.pathname === pathname
      ? selection.panelId
      : (routePanelId ?? selection.panelId)
  const [recentOpen, setRecentOpen] = useState(true)
  const panelVisible = isMobile || state === "expanded"
  const books = canRole(role, BOOKS_ROLES)
  // Create shortcuts follow the person's permissions as well as the role.
  const { user } = useAuth()
  const commandKey = usesCommandKey() ? "⌘K" : "Ctrl K"
  const visiblePanels = NAV_PANELS.filter((panel) =>
    panelDestinations(panel).some((item) =>
      canAccessDestination(item, role, capabilities)
    )
  )
  const shownPanel =
    visiblePanels.find((panel) => panel.id === shownPanelId) ?? visiblePanels[0]
  const panelItems = shownPanel.items.filter((item) =>
    canAccessDestination(item, role, capabilities)
  )
  const groupItems =
    shownPanel.group?.items.filter((item) =>
      canAccessDestination(item, role, capabilities)
    ) ?? []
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
  const pinnedPanelItems = pinnedInOrder(panelItems)
  const pinnedGroupItems = pinnedInOrder(groupItems)
  const listItems = unpinnedItems(panelItems)
  const foldItems = unpinnedItems(groupItems)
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
    setSelection({ pathname, panelId })
    if (!isMobile && state === "collapsed") setOpen(true)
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

  const panelAction: {
    label: string
    onSelect: () => void
    warm?: boolean
  } | null =
    shownPanel.id === "home" || shownPanel.id === "sales"
      ? {
          label: t("shell.newSale"),
          warm: true,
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

  function renderPageRow(item: NavDestination, pinnable: boolean) {
    const active = pathIsActive(pathname, item.to)
    const pinned = memory.isPinned(item.to)
    const label = t(item.label)
    return (
      <SidebarMenuItem key={item.to}>
        <SidebarMenuButton
          render={<Link to={item.to} />}
          isActive={active}
          aria-current={active ? "page" : undefined}
          onClick={closeMobile}
        >
          <HugeiconsIcon
            icon={item.icon}
            strokeWidth={1.8}
            aria-hidden="true"
          />
          <span>{label}</span>
        </SidebarMenuButton>
        {pinnable ? (
          <SidebarMenuAction
            showOnHover
            aria-label={t(pinned ? "shell.unpin" : "shell.pin", { label })}
            onClick={() => {
              if (pinned) memory.unpin(item.to)
              else memory.pin({ href: item.to, label, kind: "page" })
              // The row moves between lists; keep focus on its new action.
              focusPanelAction(
                t(pinned ? "shell.pin" : "shell.unpin", { label })
              )
            }}
          >
            <HugeiconsIcon
              icon={pinned ? PinOffIcon : PinIcon}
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
    const selected = panelVisible
      ? shownPanel.id === panel.id
      : routePanelId === panel.id
    return (
      <SidebarMenuItem key={panel.id}>
        <SidebarMenuButton
          type="button"
          size="rail"
          isActive={selected}
          aria-label={t(panel.label)}
          aria-pressed={panelVisible ? shownPanel.id === panel.id : false}
          aria-controls="sidebar-panel"
          tooltip={{
            children: t(panel.label),
            side: rtl ? "left" : "right",
            hidden: isMobile,
          }}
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
        </SidebarMenuButton>
      </SidebarMenuItem>
    )
  }

  /** A rail icon that opens its page (Calendar) rather than a panel. */
  function renderFullPageRailButton(panel: NavPanel) {
    const destination = panel.items[0]
    const active = pathIsActive(pathname, destination.to)
    return (
      <SidebarMenuItem key={panel.id}>
        <SidebarMenuButton
          type="button"
          size="rail"
          isActive={active}
          aria-label={t(panel.label)}
          aria-current={active ? "page" : undefined}
          tooltip={{
            children: t(panel.label),
            side: rtl ? "left" : "right",
            hidden: isMobile,
          }}
          onClick={() => {
            closeMobile()
            if (!active) void navigate({ to: destination.to })
          }}
        >
          <HugeiconsIcon icon={panel.icon} strokeWidth={2} aria-hidden="true" />
        </SidebarMenuButton>
      </SidebarMenuItem>
    )
  }

  return (
    <>
      <Sidebar
        printHidden
        variant="frame"
        collapsible="icon"
        side={rtl ? "right" : "left"}
        dir={rtl ? "rtl" : "ltr"}
      >
        <div className="flex size-full min-h-0 overflow-hidden">
          <div className="flex w-(--sidebar-width-icon) shrink-0 flex-col items-center gap-2 border-e border-sidebar-border py-2 group-data-[collapsible=icon]:border-e-0">
            <SidebarTrigger className="size-11" />
            <nav
              aria-label={t("shell.sections")}
              className="flex min-h-0 flex-1 flex-col justify-between gap-2"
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
          <div
            id="sidebar-panel"
            className="flex min-w-0 flex-1 flex-col group-data-[collapsible=icon]:hidden"
          >
            {/* The shop row lines up with the rail's toggle and each row
                below with a rail icon: 44px rows on a 48px step. */}
            <SidebarHeader size="compact">
              <div className="mb-1">
                <SidebarShopMenu
                  role={role}
                  shopName={shopName}
                  logoSrc={shopLogo}
                  onNavigate={closeMobile}
                />
              </div>
              <div className="flex h-11 min-w-0 items-center gap-2 ps-3">
                <SidebarTitle id="sidebar-panel-title" className="flex-1">
                  {t(shownPanel.label)}
                </SidebarTitle>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("shell.searchWithShortcut", {
                    shortcut: commandKey,
                  })}
                  onClick={openSearch}
                >
                  <HugeiconsIcon icon={SearchIcon} strokeWidth={2} />
                </Button>
              </div>
              {panelAction ? (
                <SidebarMenu>
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      type="button"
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
                  </SidebarMenuItem>
                </SidebarMenu>
              ) : null}
            </SidebarHeader>
            <SidebarContent>
              <nav aria-labelledby="sidebar-panel-title">
                {shownPanel.id === "settings" ? (
                  settingsGroups.map((group) => (
                    <SidebarGroup key={group.name} size="compact">
                      <SidebarGroupLabel>
                        {t(SECTION_GROUP_LABELS[group.name])}
                      </SidebarGroupLabel>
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
                        <SidebarGroupLabel>
                          {t("shell.pinned")}
                        </SidebarGroupLabel>
                        <SidebarGroupContent>
                          <SidebarMenu>
                            {pinnedPanelItems.map((item) =>
                              renderPageRow(item, true)
                            )}
                          </SidebarMenu>
                        </SidebarGroupContent>
                      </SidebarGroup>
                    ) : null}
                    {shownPanel.group && pinnedGroupItems.length > 0 ? (
                      <SidebarGroup size="compact">
                        <SidebarGroupLabel>
                          {t(shownPanel.group.pinnedLabel)}
                        </SidebarGroupLabel>
                        <SidebarGroupContent>
                          <SidebarMenu>
                            {pinnedGroupItems.map((item) =>
                              renderPageRow(item, true)
                            )}
                          </SidebarMenu>
                        </SidebarGroupContent>
                      </SidebarGroup>
                    ) : null}
                    <SidebarGroup size="compact">
                      {hasPinnedPages && listItems.length > 0 ? (
                        <SidebarGroupLabel>
                          {t("shell.pages")}
                        </SidebarGroupLabel>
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
                      >
                        <SidebarMenu>
                          {foldItems.map((item) => renderPageRow(item, true))}
                        </SidebarMenu>
                      </FoldingGroup>
                    ) : null}
                    {shownPanel.id === "home" ? (
                      <>
                        <SidebarGroup size="compact">
                          <SidebarGroupLabel>
                            {t("shell.pinned")}
                          </SidebarGroupLabel>
                          <SidebarGroupContent>
                            {memory.pinned.length > 0 ? (
                              <SidebarMenu>
                                {memory.pinned.map((entry) => (
                                  <NavMemoryRow
                                    key={entry.href}
                                    entry={entry}
                                    action={
                                      <SidebarMenuAction
                                        showOnHover
                                        aria-label={t("shell.unpin", {
                                          label: navMemoryLabel(entry, t),
                                        })}
                                        onClick={() => memory.unpin(entry.href)}
                                      >
                                        <HugeiconsIcon
                                          icon={PinOffIcon}
                                          strokeWidth={1.8}
                                          aria-hidden="true"
                                        />
                                      </SidebarMenuAction>
                                    }
                                  />
                                ))}
                              </SidebarMenu>
                            ) : (
                              <p className="flex min-h-11 items-center px-3 text-xs text-sidebar-foreground/70">
                                {t("shell.pinnedEmpty")}
                              </p>
                            )}
                          </SidebarGroupContent>
                        </SidebarGroup>
                        <FoldingGroup
                          label={t("shell.recent")}
                          open={recentOpen}
                          onOpenChange={setRecentOpen}
                        >
                          {memory.recent.length > 0 ? (
                            <SidebarMenu>
                              {memory.recent.map((entry) => (
                                <NavMemoryRow
                                  key={entry.href}
                                  entry={entry}
                                  action={null}
                                />
                              ))}
                            </SidebarMenu>
                          ) : (
                            <p className="flex min-h-11 items-center px-3 text-xs text-sidebar-foreground/70">
                              {t("shell.recentEmpty")}
                            </p>
                          )}
                        </FoldingGroup>
                      </>
                    ) : null}
                  </>
                )}
              </nav>
            </SidebarContent>
            <SidebarFooter>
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
  const { openSale, warmSale } = useNewSale()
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
  const primaryItems = isInventory
    ? items.filter((item) => INVENTORY_PRIMARY_PATHS.has(item.to))
    : items
  const overflowItems = isInventory
    ? items.filter((item) => !INVENTORY_PRIMARY_PATHS.has(item.to))
    : []
  const overflowActive = overflowItems.some((item) =>
    pathIsActive(pathname, item.to)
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

  if (!isMobile || !dockVisible(section, items, pathname)) {
    return null
  }

  return (
    <div
      className="mobile-section-dock no-print"
      data-section={section}
      data-count={primaryItems.length + (overflowItems.length > 0 ? 1 : 0)}
    >
      <nav
        aria-label={t("shell.dock.pages", { section: sectionLabel })}
        className="mobile-section-dock__tabs mobile-section-dock__glass"
      >
        {primaryItems.map((item) => {
          const active = pathIsActive(pathname, item.to)
          return (
            <Link
              key={item.to}
              to={item.to}
              aria-label={t(item.label)}
              aria-current={active ? "page" : undefined}
              className="mobile-section-dock__tab"
              data-active={active ? "" : undefined}
            >
              <HugeiconsIcon
                icon={item.icon}
                strokeWidth={1.8}
                aria-hidden="true"
              />
              <span aria-hidden="true" className="mobile-section-dock__label">
                {item.to === "/purchase-orders" ? (
                  <>
                    <span className="mobile-section-dock__label-full">
                      {t(item.label)}
                    </span>
                    <span className="mobile-section-dock__label-short">
                      {t("nav.purchaseOrdersShort")}
                    </span>
                  </>
                ) : (
                  t(item.label)
                )}
              </span>
            </Link>
          )
        })}
        {overflowItems.length > 0 ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  aria-label={t("shell.dock.moreInventory")}
                  aria-current={overflowActive ? "page" : undefined}
                  // oxlint-disable-next-line shadcn/no-restyle -- Mobile dock tab: styled by mobile-section-dock.css, which owns the glass dock.
                  className="mobile-section-dock__tab"
                  data-active={overflowActive ? "" : undefined}
                />
              }
            >
              <HugeiconsIcon
                icon={MoreHorizontalIcon}
                strokeWidth={1.8}
                aria-hidden="true"
              />
              <span className="mobile-section-dock__label" aria-hidden="true">
                {t("shell.dock.more")}
              </span>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align={rtl ? "start" : "end"}
              side="top"
              sideOffset={12}
              className="w-56"
            >
              <DropdownMenuGroup>
                {overflowItems.map((item) => (
                  <DropdownMenuItem
                    key={item.to}
                    variant="navigation"
                    aria-current={
                      pathIsActive(pathname, item.to) ? "page" : undefined
                    }
                    onClick={() => void navigate({ to: item.to })}
                  >
                    <HugeiconsIcon
                      icon={item.icon}
                      strokeWidth={1.8}
                      aria-hidden="true"
                    />
                    {t(item.label)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </nav>
      {isSales ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                aria-label={t("shell.dock.create", { section: t("nav.sales") })}
                onPointerEnter={warmSale}
                onFocus={warmSale}
                // oxlint-disable-next-line shadcn/no-restyle -- Mobile dock create button: styled by mobile-section-dock.css, which owns the glass dock.
                className="mobile-section-dock__create mobile-section-dock__glass"
              />
            }
          >
            <HugeiconsIcon
              icon={Add01Icon}
              strokeWidth={2}
              aria-hidden="true"
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align={rtl ? "start" : "end"}
            side="top"
            sideOffset={12}
            className="w-56"
          >
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => openSale()}>
                <HugeiconsIcon
                  icon={ShoppingCart01Icon}
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
                {t("shell.newSale")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => void navigate(newInvoiceLink())}>
                <HugeiconsIcon
                  icon={Invoice01Icon}
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
                {t("shell.newInvoice")}
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => void navigate({ to: "/quotes/new", search: {} })}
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
                  onClick={() =>
                    void navigate({
                      to: "/customers",
                      search: { create: true },
                    })
                  }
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
          </DropdownMenuContent>
        </DropdownMenu>
      ) : isFinance ? (
        financeActions.length === 0 && !canRole(role, BOOKS_ROLES) ? null : (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  aria-label={t("shell.dock.create", {
                    section: t("nav.money"),
                  })}
                  // oxlint-disable-next-line shadcn/no-restyle -- Mobile dock create button: styled by mobile-section-dock.css, which owns the glass dock.
                  className="mobile-section-dock__create mobile-section-dock__glass"
                />
              }
            >
              <HugeiconsIcon
                icon={Add01Icon}
                strokeWidth={2}
                aria-hidden="true"
              />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align={rtl ? "start" : "end"}
              side="top"
              sideOffset={12}
              className="w-64"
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
            </DropdownMenuContent>
          </DropdownMenu>
        )
      ) : isInventory ? (
        inventoryCreate ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  aria-label={t("shell.dock.create", {
                    section: t("nav.inventory"),
                  })}
                  // oxlint-disable-next-line shadcn/no-restyle -- Mobile dock create button: styled by mobile-section-dock.css, which owns the glass dock.
                  className="mobile-section-dock__create mobile-section-dock__glass"
                />
              }
            >
              <HugeiconsIcon
                icon={Add01Icon}
                strokeWidth={2}
                aria-hidden="true"
              />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align={rtl ? "start" : "end"}
              side="top"
              sideOffset={12}
              className="w-56"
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
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null
      ) : purchasingCreateItems.length === 0 && !canAddSupplier ? null : (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                aria-label={t("shell.dock.create", {
                  section: t("nav.purchasing"),
                })}
                // oxlint-disable-next-line shadcn/no-restyle -- Mobile dock create button: styled by mobile-section-dock.css, which owns the glass dock.
                className="mobile-section-dock__create mobile-section-dock__glass"
              />
            }
          >
            <HugeiconsIcon
              icon={Add01Icon}
              strokeWidth={2}
              aria-hidden="true"
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align={rtl ? "start" : "end"}
            side="top"
            sideOffset={12}
            className="w-56"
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
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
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
    pathname === "/sell" ||
    pathname === "/invoices" ||
    pathname.startsWith("/invoices/") ||
    pathname === "/quotes" ||
    pathname.startsWith("/quotes/") ||
    pathname === "/money" ||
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
        <SaleWorkspaceProvider>
          <RecordPeekProvider>
            <SkipLink />
            <AppFrame
              width="19rem"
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
                </>
              }
            >
              <SidebarTrigger
                printHidden
                className={`mb-4 md:hidden ${hasMobilePageHeader ? "max-md:hidden" : ""}`}
              />
              <ShopNoticesBar />
              {children}
            </AppFrame>
          </RecordPeekProvider>
        </SaleWorkspaceProvider>
      ) : (
        <div className="flex min-h-svh flex-col bg-background text-foreground">
          <SkipLink />
          <header className="no-print border-b border-border">
            <div className="flex items-center gap-2 px-4 py-3">
              <p className="font-heading text-lg font-medium tracking-tight">
                Khanect Kawave
              </p>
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

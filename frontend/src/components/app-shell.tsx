import { flushSync } from "react-dom"
import {
  isConsolePage,
  isPublicEntry,
  isStandalonePublicPage,
} from "@/lib/public-routes"
import {
  hasConsole as sessionHasConsole,
  useConsoleSummaryPolling,
  useConsoleWaiting,
  useHasConsole,
} from "@/features/console/console-api"
import { ConsoleMenuRow } from "@/features/console/console-menu-row"
import { BusinessSwitcher } from "@/components/business-switcher"
import { CommandPaletteMount } from "@/components/command-palette/command-palette-mount"
import { SessionAccessGate } from "@/components/session-access"
import { useNewSale } from "@/features/sell/use-new-sale"
import { SaleWorkspaceProvider } from "@/features/sell/sale-workspace-provider"
import type { GettingStartedGuide as LoadedGuide } from "@/components/getting-started-guide"
import "@/components/mobile-section-dock.css"
import {
  lazy,
  Suspense,
  useState,
  type ComponentProps,
  type ComponentType,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from "react"
import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate, useRouterState } from "@tanstack/react-router"
import {
  Analytics01Icon,
  Add01Icon,
  ArrowDown01Icon,
  CircleQuestionMarkIcon,
  CardExchange01Icon,
  DeliveryReturn01Icon,
  GridViewIcon,
  Home01Icon,
  FileDollarIcon,
  Invoice01Icon,
  Logout01Icon,
  Money01Icon,
  MoreHorizontalIcon,
  Moon02Icon,
  Package01Icon,
  PackageReceive01Icon,
  PencilEdit02Icon,
  PinIcon,
  PinOffIcon,
  SearchIcon,
  Settings01Icon,
  Settings02Icon,
  Shield01Icon,
  SidebarLeftIcon,
  ShoppingBag01Icon,
  ShoppingCart01Icon,
  SmartPhone01Icon,
  Sun01Icon,
  Tag01Icon,
  Task01Icon,
  UserGroupIcon,
  UserIcon,
  DeliveryTruck01Icon,
  BookOpen01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { useTheme } from "@/components/theme-provider"
import { Avatar, AvatarBadge, AvatarFallback } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { requestPaletteOpen } from "@/components/command-palette/palette-bus"
import { Kbd } from "@/components/ui/kbd"
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { TooltipProvider } from "@/components/ui/tooltip"
import { errorMessage } from "@/components/form-utils"
import { needsFirstPassword } from "@/features/auth/first-password"
import { waitingForAccess } from "@/features/auth/shop-access"
import { newInvoiceLink } from "@/features/invoices/invoice-links"
import { MONEY_ACTIONS, type MoneyActionId } from "@/features/money/money-model"
import { usesCommandKey } from "@/features/sales-documents/use-editor-shortcuts"
import {
  SECTION_GROUP_LABELS,
  useSettingsSections,
} from "@/features/settings/settings-sections"
import {
  LANGUAGE_OPTIONS,
  useT,
  type MessageKey,
  type Translate,
} from "@/lib/i18n/i18n"
import { useNavMemory, type NavMemoryEntry } from "@/components/nav-memory"
import { RecordPeekProvider } from "@/components/record-peek"
import { recordPeekTarget, useRecordPeek } from "@/components/record-peek-model"
import { useAuth } from "@/lib/auth"
import { useAppearance } from "@/lib/appearance-context"
import type { AppearanceLanguage } from "@/lib/appearance"
import { useDirectionSetting } from "@/lib/direction-context"
import { fetchSettings } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { can } from "@/lib/permissions"
import { canRole } from "@/lib/roles"
import type { RetailCapabilities, Role } from "@/lib/types"

type AppPath =
  | "/"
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

type PanelId = "home" | DockSection | "settings"

/**
 * One rail icon and the panel it opens. `group` is a heading that folds
 * further pages away (Stock).
 */
type NavPanel = {
  id: PanelId
  label: MessageKey
  icon: typeof Home01Icon
  items: NavDestination[]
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
        dock: false,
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
        dock: false,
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
        dock: false,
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

/** The panel that owns a page, or null for pages outside every panel. */
function panelForPath(pathname: string): PanelId | null {
  return (
    NAV_PANELS.find((panel) =>
      panelDestinations(panel).some((item) => pathIsActive(pathname, item.to))
    )?.id ?? null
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

type HelpItem = {
  icon: typeof Home01Icon
  label: string
  shortcut?: ReactNode
  onSelect: () => void
}

function AccountMenu({
  username,
  role,
  shopName,
  rtl,
  dark,
  onTheme,
  helpItems,
  onSignOut,
}: {
  username: string
  role: Role
  shopName?: string
  rtl: boolean
  dark: boolean
  onTheme: (theme: "light" | "dark") => void
  helpItems: HelpItem[]
  onSignOut: () => Promise<void>
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState<string | null>(null)
  const hasConsole = useHasConsole()
  // Shops waiting for the product owner; AppShell keeps the count fresh.
  const consoleWaiting = useConsoleWaiting(hasConsole)
  const initials = username.trim().slice(0, 2).toUpperCase() || "?"

  function closeMenu() {
    setOpen(false)
    setHelpOpen(false)
  }

  async function handleSignOut() {
    setSigningOut(true)
    setSignOutError(null)
    try {
      await onSignOut()
      closeMenu()
    } catch (error: unknown) {
      setSignOutError(errorMessage(error, t("shell.signOutFailed")))
    } finally {
      setSigningOut(false)
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen)
        if (!nextOpen) setHelpOpen(false)
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={
              consoleWaiting > 0
                ? t("shell.accountMenuConsoleWaiting", {
                    username,
                    count: consoleWaiting,
                  })
                : t("shell.accountMenu", { username })
            }
            // oxlint-disable-next-line shadcn/no-restyle -- Sidebar avatar button: a one-off icon-button treatment that no shared trigger variant provides.
            className="flex size-10 shrink-0 items-center justify-center rounded-xl outline-hidden transition-colors hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring max-md:size-11"
          />
        }
      >
        <Avatar size="sm" aria-hidden="true" className="shrink-0">
          <AvatarFallback variant="brand">{initials}</AvatarFallback>
          {/* A calm dot when shops wait for the product owner; the trigger's
              name says how many, and the Console row shows the number. */}
          {consoleWaiting > 0 ? <AvatarBadge /> : null}
        </Avatar>
      </PopoverTrigger>
      <PopoverContent
        variant="compact-menu"
        side={rtl ? "left" : "right"}
        align="end"
        sideOffset={10}
        className="w-64 max-w-[calc(100vw-1rem)]"
      >
        <div className="flex min-w-0 items-center gap-2.5 px-2.5 py-2.5">
          <Avatar
            size="default"
            aria-hidden="true"
            className="size-10 shrink-0"
          >
            <AvatarFallback variant="brand">{initials}</AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <PopoverTitle dir="auto" variant="compact">
              {username}
            </PopoverTitle>
            <p className="truncate text-xs text-muted-foreground">
              {t(ROLE_LABELS[role])}
              {shopName ? ` · ${shopName}` : ""}
            </p>
          </div>
        </div>
        <div className="mx-2 my-1 border-t border-border" />
        {hasConsole ? (
          <>
            <ConsoleMenuRow onNavigate={closeMenu} />
            <div className="mx-2 my-1 border-t border-border" />
          </>
        ) : null}
        <div>
          <Button
            type="button"
            variant="menu-row"
            size="menu-row"
            aria-expanded={helpOpen}
            aria-controls="account-help-options"
            onClick={() => setHelpOpen((current) => !current)}
            className="text-start"
          >
            <HugeiconsIcon
              icon={CircleQuestionMarkIcon}
              strokeWidth={2}
              className="size-4 shrink-0"
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1">{t("shell.help")}</span>
            <HugeiconsIcon
              icon={ArrowDown01Icon}
              strokeWidth={2}
              className={`size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none ${helpOpen ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
          </Button>
          <div
            id="account-help-options"
            hidden={!helpOpen}
            className="flex flex-col ps-6"
          >
            {helpItems.map((item) => (
              <Button
                key={item.label}
                type="button"
                variant="menu-row"
                size="menu-row"
                onClick={() => {
                  closeMenu()
                  item.onSelect()
                }}
                className="text-start"
              >
                <HugeiconsIcon
                  icon={item.icon}
                  strokeWidth={2}
                  className="size-4 shrink-0"
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {item.shortcut ? <Kbd>{item.shortcut}</Kbd> : null}
              </Button>
            ))}
          </div>
        </div>
        <div className="mx-2 my-1 border-t border-border" />
        <div className="flex flex-col gap-1 px-2.5 py-1.5">
          <ToggleGroup
            aria-label={t("shell.colorTheme")}
            variant="outline"
            className="w-full"
            value={[dark ? "dark" : "light"]}
            onValueChange={(values) => {
              const theme = values[0]
              // Choosing the active theme again keeps it.
              if (theme === "light" || theme === "dark") onTheme(theme)
            }}
          >
            {[
              {
                label: t("shell.theme.light"),
                value: "light" as const,
                icon: Sun01Icon,
              },
              {
                label: t("shell.theme.dark"),
                value: "dark" as const,
                icon: Moon02Icon,
              },
            ].map((option) => (
              <ToggleGroupItem
                key={option.value}
                value={option.value}
                className="flex-1"
              >
                <HugeiconsIcon
                  icon={option.icon}
                  strokeWidth={2}
                  aria-hidden="true"
                />
                {option.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <div className="mx-2 my-1 border-t border-border" />
        <Button
          type="button"
          variant="menu-row"
          size="menu-row"
          disabled={signingOut}
          onClick={() => void handleSignOut()}
          className="text-start"
        >
          <HugeiconsIcon
            icon={Logout01Icon}
            strokeWidth={2}
            className="size-4 shrink-0"
            aria-hidden="true"
          />
          {signingOut ? t("shell.signingOut") : t("shell.signOut")}
        </Button>
        {signOutError ? (
          <p role="alert" className="px-2 pb-1 text-xs text-destructive">
            {signOutError}
          </p>
        ) : null}
      </PopoverContent>
    </Popover>
  )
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
  dark,
  username,
  shopName,
  capabilities,
  onTheme,
  onSignOut,
}: {
  role: Role
  rtl: boolean
  dark: boolean
  username: string
  shopName?: string
  capabilities?: RetailCapabilities
  onTheme: (theme: "light" | "dark") => void
  onSignOut: () => Promise<void>
}) {
  const { isMobile, setOpenMobile, setOpen, state, toggleSidebar } =
    useSidebar()
  const { openSale, warmSale } = useNewSale()
  const t = useT()
  const navigate = useNavigate()
  const memory = useNavMemory()
  const [guideOpen, setGuideOpen] = useState(false)
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const draftsActive = useRouterState({
    select: (state) =>
      state.location.pathname === "/invoices" &&
      (state.location.search as { view?: unknown }).view === "drafts",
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

  const helpItems: HelpItem[] = [
    {
      icon: SearchIcon,
      label: t("shell.searchActions"),
      shortcut: <span dir="ltr">{commandKey}</span>,
      onSelect: () => {
        requestPaletteOpen()
        closeMobile()
      },
    },
    {
      icon: ShoppingCart01Icon,
      label: t("shell.newSale"),
      shortcut: <span dir="ltr">Alt N</span>,
      onSelect: () => {
        openSale()
        closeMobile()
      },
    },
    {
      icon: BookOpen01Icon,
      label: t("shell.gettingStarted"),
      onSelect: () => {
        closeMobile()
        setGuideOpen(true)
      },
    },
    {
      icon: SidebarLeftIcon,
      label: isMobile ? t("shell.closeSidebar") : t("shell.toggleSidebar"),
      shortcut: isMobile ? undefined : <span dir="ltr">Ctrl B</span>,
      onSelect: toggleSidebar,
    },
    {
      icon: Settings01Icon,
      label: t("shell.appearanceSettings"),
      onSelect: () => {
        closeMobile()
        void navigate({
          to: "/settings/$section",
          params: { section: "appearance" },
        })
      },
    },
  ]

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
    // The Drafts row owns the Invoices drafts view.
    const draftsTab = item.to === "/invoices" && draftsActive
    const active = pathIsActive(pathname, item.to) && !draftsTab
    const pinned = memory.isPinned(item.to)
    const label = t(item.label)
    return (
      <SidebarMenuItem key={item.to}>
        <SidebarMenuButton
          render={
            <Link
              to={item.to}
              activeOptions={draftsTab ? { exact: true } : undefined}
            />
          }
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
            <AccountMenu
              username={username}
              role={role}
              shopName={shopName}
              rtl={rtl}
              dark={dark}
              onTheme={onTheme}
              helpItems={helpItems}
              onSignOut={onSignOut}
            />
          </div>
          <div
            id="sidebar-panel"
            className="flex min-w-0 flex-1 flex-col group-data-[collapsible=icon]:hidden"
          >
            {/* The title row lines up with the rail's toggle and each row
                below with a rail icon: 44px rows on a 48px step. */}
            <SidebarHeader size="compact">
              <div className="mb-1 flex h-11 min-w-0 items-center gap-2 ps-3">
                <p
                  id="sidebar-panel-title"
                  className="min-w-0 flex-1 truncate font-heading text-base font-medium"
                >
                  {t(shownPanel.label)}
                </p>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="max-md:size-11"
                  aria-label={t("shell.searchWithShortcut", {
                    shortcut: commandKey,
                  })}
                  onClick={openSearch}
                >
                  <HugeiconsIcon icon={SearchIcon} strokeWidth={2} />
                </Button>
              </div>
              {shownPanel.id === "home" ? <BusinessSwitcher /> : null}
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
                      {hasPinnedPages &&
                      (listItems.length > 0 || shownPanel.id === "sales") ? (
                        <SidebarGroupLabel>
                          {t("shell.pages")}
                        </SidebarGroupLabel>
                      ) : null}
                      <SidebarGroupContent>
                        <SidebarMenu>
                          {listItems.map((item) =>
                            renderPageRow(item, pinnable)
                          )}
                          {shownPanel.id === "sales" ? (
                            <SidebarMenuItem>
                              <SidebarMenuButton
                                render={
                                  <Link
                                    to="/invoices"
                                    search={{ view: "drafts" }}
                                    activeOptions={{ includeSearch: true }}
                                  />
                                }
                                isActive={draftsActive}
                                onClick={closeMobile}
                              >
                                <HugeiconsIcon
                                  icon={PencilEdit02Icon}
                                  strokeWidth={1.8}
                                  aria-hidden="true"
                                />
                                <span>{t("nav.drafts")}</span>
                              </SidebarMenuButton>
                            </SidebarMenuItem>
                          ) : null}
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
  // Purchases, purchase orders and trade-ins all record a purchase.
  const purchasingCreateItems = can(user, "purchase_record") ? items : []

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
      ) : purchasingCreateItems.length === 0 ? null : (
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
  const {
    user,
    logout,
    isLoading: sessionLoading,
    isError: sessionError,
  } = useAuth()
  // A shop waiting for approval, or a person who still has to create their
  // first password, has no settings to read yet.
  const settings = useQuery({
    queryKey: keys.settings,
    queryFn: fetchSettings,
    enabled:
      Boolean(user) && !waitingForAccess(user) && !needsFirstPassword(user),
  })
  // The product owner's waiting count, polled here so it stays fresh on every
  // page while they are signed in, not only while the account menu is open.
  useConsoleSummaryPolling(sessionHasConsole(user))
  const navigate = useNavigate()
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
  const hasMobilePageHeader =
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
  const [sidebarState, setSidebarState] = useState({
    preference: preferences.sidebar,
    open: preferences.sidebar === "expanded",
  })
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

  if (sidebarState.preference !== preferences.sidebar) {
    setSidebarState({
      preference: preferences.sidebar,
      open: preferences.sidebar === "expanded",
    })
  }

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
      (isConsolePage(pathname) && sessionHasConsole(user)) ? (
        // Signed-out `/` is the public landing page. It brings its own header
        // and `<main id="main">`; waiting for the session check keeps it from
        // flashing over Home while a signed-in session is confirmed. The
        // privacy and terms pages do the same for everyone, and the Console
        // does for the product owner.
        <div className="min-h-svh bg-background text-foreground">
          <SkipLink />
          {children}
        </div>
      ) : isConsolePage(pathname) && !user && sessionLoading ? (
        // A hard load of the Console waits for the session on a plain page,
        // so neither the signed-out header nor the shop shell flashes before
        // the owner's standalone Console frame. `/console` itself has no
        // pending component, so this is the only loading state shown.
        <div className="min-h-svh bg-background text-foreground">
          <SkipLink />
          <main
            id="main"
            tabIndex={-1}
            className="flex min-h-svh items-center justify-center outline-none"
          >
            <Spinner className="size-6" aria-label={t("console.opening")} />
          </main>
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
        <SidebarProvider
          style={{ "--sidebar-width": "19rem" } as CSSProperties}
          open={sidebarState.open}
          onOpenChange={(open) =>
            setSidebarState((current) => ({ ...current, open }))
          }
        >
          <SaleWorkspaceProvider>
            <RecordPeekProvider>
              <SkipLink />
              <AppSidebar
                role={user.role}
                rtl={rtl}
                dark={dark}
                username={user.username}
                shopName={settings.data?.shop_name}
                capabilities={settings.data?.capabilities}
                onTheme={setTheme}
                onSignOut={async () => {
                  await logout()
                  await navigate({ to: "/login" })
                }}
              />
              <SidebarInset
                variant={hasMobileDock ? "mobile-dock" : "default"}
                className={`min-w-0 ${hasMobilePageHeader ? "overflow-x-clip" : "overflow-x-hidden"}`}
              >
                <main
                  id="main"
                  tabIndex={-1}
                  className={`page-frame min-w-0 flex-1 px-4 py-6 sm:px-6 sm:py-8 xl:px-10 ${hasMobileDock ? "max-md:pb-32" : ""}`}
                >
                  <SidebarTrigger
                    printHidden
                    className={`mb-4 md:hidden ${hasMobilePageHeader ? "max-md:hidden" : ""}`}
                  />
                  {children}
                </main>
              </SidebarInset>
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
            </RecordPeekProvider>
          </SaleWorkspaceProvider>
        </SidebarProvider>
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

import { flushSync } from "react-dom"
import { isPublicEntry } from "@/lib/public-routes"
import { BusinessSwitcher } from "@/components/business-switcher"
import { CommandPaletteMount } from "@/components/command-palette/command-palette-mount"
import { SessionAccessGate } from "@/components/session-access"
import { useNewSale } from "@/features/sell/use-new-sale"
import { SaleWorkspaceProvider } from "@/features/sell/sale-workspace-provider"
import { GettingStartedGuide } from "@/components/getting-started-guide"
import BranchedMenu from "@/components/BranchedMenu"
import "@/components/mobile-section-dock.css"
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useState,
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
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { useTheme } from "@/components/theme-provider"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Label } from "@/components/ui/label"
import { Kbd } from "@/components/ui/kbd"
import { requestPaletteOpen } from "@/components/command-palette/palette-bus"
import { HelpPopper } from "@/components/ui/help-popper"
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar"
import { Switch } from "@/components/ui/switch"
import { TooltipProvider } from "@/components/ui/tooltip"
import { errorMessage } from "@/components/form-utils"
import { newInvoiceLink } from "@/features/invoices/invoice-links"
import { MONEY_ACTIONS, type MoneyActionId } from "@/features/money/money-model"
import { usesCommandKey } from "@/features/sales-documents/use-editor-shortcuts"
import type { SettingsSection } from "@/features/settings/settings-model"
import { SettingsDialogContext } from "@/features/settings/settings-dialog-context"
import { useAuth } from "@/lib/auth"
import { useAppearance } from "@/lib/appearance-context"
import { useDirectionSetting } from "@/lib/direction-context"
import { fetchSettings } from "@/lib/api"
import { keys } from "@/lib/query-keys"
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
  | "/parties"
  | "/money"
  | "/reports"
  | "/warranties"
  | "/accounting"
  | "/settings"

type NavDestination = {
  to: AppPath
  label: string
  icon: typeof Home01Icon
  roles: Role[]
  capability?: keyof RetailCapabilities
}

type NavLink = NavDestination & {
  kind: "link"
  icon: typeof Home01Icon
}

type NavSection = {
  kind: "section"
  id: string
  label: string
  icon: typeof Home01Icon
  items: NavDestination[]
}

type NavEntry = NavLink | NavSection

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
const SettingsWorkspace = lazy(() =>
  import("@/features/settings/settings-workspace").then((module) => ({
    default: module.SettingsWorkspace,
  }))
)
const FINANCE_QUICK_ACTION_IDS = new Set<MoneyActionId>([
  "customer-payment",
  "customer-deposit",
  "supplier-payment",
  "expense",
])

const NAV_ENTRIES: NavEntry[] = [
  {
    kind: "link",
    to: "/",
    label: "Home",
    roles: ALL_ROLES,
    icon: Home01Icon,
  },
  {
    kind: "section",
    id: "sales",
    label: "Sales",
    icon: ShoppingCart01Icon,
    items: [
      {
        to: "/invoices",
        label: "Invoices",
        icon: Invoice01Icon,
        roles: ALL_ROLES,
      },
      {
        to: "/quotes",
        label: "Quotes",
        icon: FileDollarIcon,
        roles: ALL_ROLES,
      },
      {
        to: "/warranties",
        label: "Warranties",
        icon: Shield01Icon,
        roles: ALL_ROLES,
        capability: "warranties",
      },
    ],
  },
  {
    kind: "section",
    id: "purchasing",
    label: "Purchasing",
    icon: ShoppingBag01Icon,
    items: [
      {
        to: "/purchases",
        label: "Purchases",
        icon: ShoppingBag01Icon,
        roles: BOOKS_ROLES,
      },
      {
        to: "/purchase-orders",
        label: "Purchase orders",
        icon: Task01Icon,
        roles: BOOKS_ROLES,
      },
      {
        to: "/trade-ins",
        label: "Trade-ins",
        icon: CardExchange01Icon,
        roles: BOOKS_ROLES,
        capability: "trade_ins",
      },
    ],
  },
  {
    kind: "section",
    id: "inventory",
    label: "Inventory",
    icon: Package01Icon,
    items: [
      {
        to: "/catalog",
        label: "Catalog",
        icon: GridViewIcon,
        roles: ALL_ROLES,
      },
      {
        to: "/devices",
        label: "Devices",
        icon: SmartPhone01Icon,
        roles: ALL_ROLES,
        capability: "device_identity",
      },
      {
        to: "/stock-movements",
        label: "Stock history",
        icon: PackageReceive01Icon,
        roles: BOOKS_ROLES,
      },
      {
        to: "/stocktakes",
        label: "Stock counts",
        icon: Task01Icon,
        roles: BOOKS_ROLES,
      },
      {
        to: "/adjustments",
        label: "Stock corrections",
        icon: Settings02Icon,
        roles: ["owner"],
      },
      {
        to: "/transfers",
        label: "Transfers",
        icon: DeliveryReturn01Icon,
        roles: BOOKS_ROLES,
      },
      {
        to: "/lots",
        label: "Batches & expiry",
        icon: Tag01Icon,
        roles: BOOKS_ROLES,
      },
    ],
  },
  {
    kind: "section",
    id: "finance",
    label: "Money",
    icon: Money01Icon,
    items: [
      {
        to: "/money",
        label: "Cash & payments",
        icon: Money01Icon,
        roles: ALL_ROLES,
      },
      {
        to: "/accounting",
        label: "Accounting",
        icon: Invoice01Icon,
        roles: BOOKS_ROLES,
      },
    ],
  },
  {
    kind: "link",
    to: "/parties",
    label: "Customers & suppliers",
    roles: ALL_ROLES,
    icon: UserGroupIcon,
  },
  {
    kind: "link",
    to: "/reports",
    label: "Reports",
    roles: ALL_ROLES,
    icon: Analytics01Icon,
  },
  {
    kind: "link",
    to: "/settings",
    label: "Settings",
    roles: ALL_ROLES,
    icon: Settings01Icon,
  },
]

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
  rtl,
  dark,
  onDirection,
  onTheme,
}: {
  rtl: boolean
  dark: boolean
  onDirection: (checked: boolean) => void
  onTheme: () => void
}) {
  return (
    <div className="ms-auto flex max-w-full min-w-0 flex-wrap items-center justify-end gap-2">
      <div className="flex shrink-0 items-center gap-2">
        <Switch
          id="rtl-toggle"
          checked={rtl}
          onCheckedChange={(checked) => onDirection(checked)}
        />
        <Label htmlFor="rtl-toggle">RTL</Label>
      </div>
      <Button variant="outline" size="sm" onClick={onTheme}>
        {dark ? "Light" : "Dark"}
      </Button>
    </div>
  )
}

function AccountMenu({
  username,
  role,
  shopName,
  rtl,
  dark,
  onDirection,
  onTheme,
  onOpenSettings,
  onOpenHelp,
  onSignOut,
}: {
  username: string
  role: Role
  shopName?: string
  rtl: boolean
  dark: boolean
  onDirection: (checked: boolean) => void
  onTheme: (theme: "light" | "dark") => void
  onOpenSettings: () => void
  onOpenHelp: () => void
  onSignOut: () => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [appearanceOpen, setAppearanceOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState<string | null>(null)
  const initials = username.trim().slice(0, 2).toUpperCase() || "?"

  function closeMenu() {
    setOpen(false)
    setAppearanceOpen(false)
  }

  async function handleSignOut() {
    setSigningOut(true)
    setSignOutError(null)
    try {
      await onSignOut()
      closeMenu()
    } catch (error: unknown) {
      setSignOutError(
        errorMessage(error, "Could not sign out. Please try again.")
      )
    } finally {
      setSigningOut(false)
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen)
        if (!nextOpen) setAppearanceOpen(false)
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={`Account menu for ${username}`}
            className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-xl px-3 text-start text-sm outline-hidden transition-colors group-data-[collapsible=icon]:size-8 group-data-[collapsible=icon]:flex-none group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0 hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          />
        }
      >
        <Avatar size="default" aria-hidden="true" className="size-5 shrink-0">
          <AvatarFallback variant="brand-compact">{initials}</AvatarFallback>
        </Avatar>
        <span
          dir="auto"
          className="min-w-0 truncate group-data-[collapsible=icon]:sr-only"
        >
          {username}
        </span>
      </PopoverTrigger>
      <PopoverContent
        variant="compact-menu"
        side="top"
        align={rtl ? "end" : "start"}
        sideOffset={10}
        className="w-64 max-w-[calc(100vw-1rem)]"
      >
        <div className="flex min-w-0 items-center gap-2.5 px-2.5 py-2.5">
          <Avatar size="default" aria-hidden="true" className="size-9 shrink-0">
            <AvatarFallback variant="brand">{initials}</AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <PopoverTitle dir="auto" variant="compact">
              {username}
            </PopoverTitle>
            <p className="truncate text-xs text-muted-foreground">
              {role[0].toUpperCase() + role.slice(1)}
              {shopName ? ` · ${shopName}` : ""}
            </p>
          </div>
        </div>
        <div className="mx-2 my-1 border-t border-border" />
        <Button
          type="button"
          variant="menu-row"
          size="menu-row"
          onClick={() => {
            closeMenu()
            onOpenSettings()
          }}
          className="text-start"
        >
          <HugeiconsIcon
            icon={Settings01Icon}
            strokeWidth={2}
            className="size-4 shrink-0"
            aria-hidden="true"
          />
          Settings
        </Button>
        <Button
          type="button"
          variant="menu-row"
          size="menu-row"
          onClick={() => {
            closeMenu()
            onOpenHelp()
          }}
          className="text-start"
        >
          <HugeiconsIcon
            icon={CircleQuestionMarkIcon}
            strokeWidth={2}
            className="size-4 shrink-0"
            aria-hidden="true"
          />
          Help & shortcuts
        </Button>
        <div>
          <Button
            type="button"
            variant="menu-row"
            size="menu-row"
            aria-expanded={appearanceOpen}
            aria-controls="account-appearance-options"
            onClick={() => setAppearanceOpen((current) => !current)}
            className="text-start"
          >
            <HugeiconsIcon
              icon={dark ? Moon02Icon : Sun01Icon}
              strokeWidth={2}
              className="size-4 shrink-0"
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1">Appearance</span>
            <span className="text-xs text-muted-foreground">
              {dark ? "Dark" : "Light"}
              {rtl ? " · RTL" : ""}
            </span>
            <HugeiconsIcon
              icon={ArrowDown01Icon}
              strokeWidth={2}
              className={`size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none ${appearanceOpen ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
          </Button>
          <div
            id="account-appearance-options"
            hidden={!appearanceOpen}
            className="px-2.5 pt-1 pb-2.5"
          >
            <div
              className="grid grid-cols-2 gap-1 rounded-lg bg-muted/60 p-1"
              aria-label="Color theme"
            >
              {[
                { label: "Light", value: "light" as const, icon: Sun01Icon },
                { label: "Dark", value: "dark" as const, icon: Moon02Icon },
              ].map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={dark === (option.value === "dark")}
                  onClick={() => onTheme(option.value)}
                  className="flex min-h-9 items-center justify-center gap-1.5 rounded-md border border-transparent px-2 text-xs font-medium outline-hidden transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-foreground"
                >
                  <HugeiconsIcon
                    icon={option.icon}
                    strokeWidth={2}
                    className="size-4"
                    aria-hidden="true"
                  />
                  {option.label}
                </button>
              ))}
            </div>
            <div className="flex min-h-11 items-center justify-between gap-2 px-1 md:min-h-10">
              <Label htmlFor="account-rtl-toggle">Right-to-left (RTL)</Label>
              <Switch
                id="account-rtl-toggle"
                size="sm"
                checked={rtl}
                onCheckedChange={onDirection}
              />
            </div>
          </div>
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
          {signingOut ? "Signing out…" : "Sign out"}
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

function AppSidebar({
  role,
  rtl,
  dark,
  username,
  shopName,
  capabilities,
  onDirection,
  onTheme,
  onOpenSettings,
  onSignOut,
}: {
  role: Role
  rtl: boolean
  dark: boolean
  username: string
  shopName?: string
  capabilities?: RetailCapabilities
  onDirection: (checked: boolean) => void
  onTheme: (theme: "light" | "dark") => void
  onOpenSettings: (section: SettingsSection) => void
  onSignOut: () => Promise<void>
}) {
  const { isMobile, setOpenMobile, setOpen, state, toggleSidebar } =
    useSidebar()
  const { openSale, warmSale } = useNewSale()
  const [helpOpen, setHelpOpen] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const activeSection = NAV_ENTRIES.find(
    (entry): entry is NavSection =>
      entry.kind === "section" &&
      entry.items.some(
        (item) =>
          canAccessDestination(item, role, capabilities) &&
          pathIsActive(pathname, item.to)
      )
  )
  const activeSectionId = activeSection?.id ?? null
  const [sectionSelection, setSectionSelection] = useState({
    pathname,
    openIds: activeSectionId ? [activeSectionId] : ([] as string[]),
    lastActiveId: activeSectionId,
  })
  const routeSectionId =
    activeSectionId ??
    (pathname.startsWith("/documents/") ? sectionSelection.lastActiveId : null)
  const routeOpenIds =
    routeSectionId && !sectionSelection.openIds.includes(routeSectionId)
      ? [...sectionSelection.openIds, routeSectionId]
      : sectionSelection.openIds
  if (sectionSelection.pathname !== pathname) {
    setSectionSelection({
      pathname,
      openIds: routeOpenIds,
      lastActiveId: routeSectionId,
    })
  }
  const expandedSectionIds =
    sectionSelection.pathname === pathname
      ? sectionSelection.openIds
      : routeOpenIds
  const hasVisibleOpenSection = NAV_ENTRIES.some(
    (entry) =>
      entry.kind === "section" &&
      expandedSectionIds.includes(entry.id) &&
      entry.items.some((item) => canAccessDestination(item, role, capabilities))
  )

  return (
    <Sidebar
      printHidden
      collapsible="icon"
      side={rtl ? "right" : "left"}
      dir={rtl ? "rtl" : "ltr"}
    >
      <SidebarHeader>
        <div className="flex min-w-0 items-center gap-2">
          <SidebarTrigger className="shrink-0" />
          <p className="min-w-0 truncate font-heading text-sm font-semibold tracking-tight group-data-[collapsible=icon]:sr-only">
            Khanect Kawave
          </p>
        </div>
        <BusinessSwitcher />
        <Button
          className="w-full justify-start group-data-[collapsible=icon]:justify-center"
          aria-label="New sale"
          onPointerEnter={warmSale}
          onFocus={warmSale}
          onClick={() => {
            openSale()
            setOpenMobile(false)
          }}
        >
          <HugeiconsIcon icon={Add01Icon} data-icon="inline-start" />
          <span className="group-data-[collapsible=icon]:sr-only">
            New sale
          </span>
        </Button>
        <Button
          variant="secondary"
          className="w-full justify-start group-data-[collapsible=icon]:justify-center"
          aria-label={`Search & actions (${usesCommandKey() ? "⌘K" : "Ctrl K"})`}
          onClick={() => {
            // Commit dismissal before opening another focus-trapping overlay.
            const returnFocus = isMobile
              ? document.querySelector<HTMLElement>(
                  'main [data-sidebar="trigger"]'
                )
              : document.activeElement instanceof HTMLElement
                ? document.activeElement
                : null
            flushSync(() => setOpenMobile(false))
            requestPaletteOpen(returnFocus)
          }}
        >
          <HugeiconsIcon icon={SearchIcon} data-icon="inline-start" />
          <span className="group-data-[collapsible=icon]:sr-only">
            Search & actions
          </span>
          <span
            dir="ltr"
            className="ms-auto group-data-[collapsible=icon]:sr-only"
          >
            <Kbd>{usesCommandKey() ? "⌘K" : "Ctrl K"}</Kbd>
          </span>
        </Button>
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label="Main">
          <SidebarGroup size="compact">
            <SidebarGroupContent>
              <SidebarMenu
                variant="branched"
                data-has-open-section={hasVisibleOpenSection ? "" : undefined}
              >
                {NAV_ENTRIES.map((entry) => {
                  if (entry.kind === "link") {
                    if (!canAccessDestination(entry, role, capabilities)) {
                      return null
                    }
                    const active = pathIsActive(pathname, entry.to)
                    return (
                      <SidebarMenuItem key={entry.to}>
                        <SidebarMenuButton
                          render={<Link to={entry.to} />}
                          isActive={active}
                          tooltip={{
                            children: entry.label,
                            side: rtl ? "left" : "right",
                          }}
                          aria-current={active ? "page" : undefined}
                          onClick={(event) => {
                            setOpenMobile(false)
                            if (
                              entry.to === "/settings" &&
                              event.button === 0 &&
                              !event.metaKey &&
                              !event.ctrlKey &&
                              !event.shiftKey &&
                              !event.altKey
                            ) {
                              event.preventDefault()
                              onOpenSettings("shop")
                            }
                          }}
                        >
                          <HugeiconsIcon icon={entry.icon} strokeWidth={2} />
                          <span>{entry.label}</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    )
                  }

                  const items = entry.items.filter((item) =>
                    canAccessDestination(item, role, capabilities)
                  )
                  if (items.length === 0) {
                    return null
                  }
                  const expanded = expandedSectionIds.includes(entry.id)
                  const visibleExpanded =
                    expanded && (isMobile || state === "expanded")
                  const active = items.some((item) =>
                    pathIsActive(pathname, item.to)
                  )
                  return (
                    <SidebarMenuItem
                      key={entry.id}
                      variant="branched-section"
                      data-first={entry.id === "sales" ? "" : undefined}
                      data-last={entry.id === "finance" ? "" : undefined}
                      data-current={active && visibleExpanded ? "" : undefined}
                    >
                      <SidebarMenuButton
                        type="button"
                        isActive={active}
                        tooltip={{
                          children: entry.label,
                          side: rtl ? "left" : "right",
                        }}
                        aria-expanded={visibleExpanded}
                        aria-current={
                          active && !visibleExpanded ? "location" : undefined
                        }
                        aria-controls={`sidebar-${entry.id}-pages`}
                        onClick={() => {
                          if (!isMobile && state === "collapsed") {
                            setOpen(true)
                            setSectionSelection((current) => ({
                              ...current,
                              pathname,
                              openIds: current.openIds.includes(entry.id)
                                ? current.openIds
                                : [...current.openIds, entry.id],
                            }))
                            return
                          }
                          setSectionSelection((current) => ({
                            ...current,
                            pathname,
                            openIds: current.openIds.includes(entry.id)
                              ? current.openIds.filter((id) => id !== entry.id)
                              : [...current.openIds, entry.id],
                          }))
                        }}
                      >
                        <HugeiconsIcon icon={entry.icon} strokeWidth={2} />
                        <span>{entry.label}</span>
                        <HugeiconsIcon
                          icon={ArrowDown01Icon}
                          strokeWidth={2}
                          aria-hidden="true"
                          className={`ms-auto size-4 transition-transform duration-200 group-data-[collapsible=icon]:hidden ${expanded ? "rotate-180" : ""}`}
                        />
                      </SidebarMenuButton>
                      <BranchedMenu
                        id={`sidebar-${entry.id}-pages`}
                        label={`${entry.label} pages`}
                        items={items}
                        activeValue={
                          items.find((item) => pathIsActive(pathname, item.to))
                            ?.to
                        }
                        open={visibleExpanded}
                        className="group-data-[collapsible=icon]:hidden"
                        renderItem={(item) => {
                          const itemActive = pathIsActive(pathname, item.to)
                          return (
                            <SidebarMenuButton
                              render={<Link to={item.to} />}
                              isActive={itemActive}
                              className="branched-menu__item text-sidebar-foreground/80"
                              aria-current={itemActive ? "page" : undefined}
                              onClick={() => setOpenMobile(false)}
                            >
                              <HugeiconsIcon
                                icon={item.icon}
                                strokeWidth={1.8}
                                aria-hidden="true"
                              />
                              <span>{item.label}</span>
                            </SidebarMenuButton>
                          )
                        }}
                      />
                    </SidebarMenuItem>
                  )
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </nav>
      </SidebarContent>
      <SidebarFooter>
        <div className="flex min-w-0 items-center gap-1 group-data-[collapsible=icon]:flex-col">
          <AccountMenu
            username={username}
            role={role}
            shopName={shopName}
            rtl={rtl}
            dark={dark}
            onDirection={onDirection}
            onTheme={onTheme}
            onOpenSettings={() => {
              setOpenMobile(false)
              onOpenSettings("shop")
            }}
            onOpenHelp={() => setHelpOpen(true)}
            onSignOut={onSignOut}
          />
          <HelpPopper
            align={rtl ? "start" : "end"}
            open={helpOpen}
            onOpenChange={setHelpOpen}
            items={[
              {
                icon: (
                  <HugeiconsIcon
                    icon={SearchIcon}
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                ),
                label: "Search & actions",
                shortcut: (
                  <span dir="ltr">{usesCommandKey() ? "⌘K" : "Ctrl K"}</span>
                ),
                onSelect: () => {
                  requestPaletteOpen()
                  setOpenMobile(false)
                },
              },
              {
                icon: (
                  <HugeiconsIcon icon={ShoppingCart01Icon} aria-hidden="true" />
                ),
                label: "New sale",
                shortcut: "Alt N",
                onSelect: () => {
                  openSale()
                  setOpenMobile(false)
                },
              },
              {
                label: "Getting started",
                onSelect: () => {
                  setOpenMobile(false)
                  setGuideOpen(true)
                },
              },
              {
                icon: (
                  <HugeiconsIcon
                    icon={SidebarLeftIcon}
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                ),
                label: isMobile ? "Close sidebar" : "Toggle sidebar",
                shortcut: isMobile ? undefined : "Ctrl B",
                onSelect: toggleSidebar,
              },
              {
                icon: (
                  <HugeiconsIcon
                    icon={Settings01Icon}
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                ),
                label: "Appearance settings",
                onSelect: () => {
                  setOpenMobile(false)
                  onOpenSettings("appearance")
                },
              },
            ]}
          />
        </div>
      </SidebarFooter>
      <GettingStartedGuide
        open={guideOpen}
        onOpenChange={setGuideOpen}
        role={role}
        capabilities={capabilities}
      />
      <SidebarRail />
    </Sidebar>
  )
}

function SkipLink() {
  return (
    <a
      href="#main"
      className="sr-only focus:not-sr-only focus:absolute focus:start-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground"
    >
      Skip to main content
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
  const { openSale, warmSale } = useNewSale()
  const { isMobile } = useSidebar()
  const navigate = useNavigate()
  const isSales = section === "sales"
  const isFinance = section === "finance"
  const isInventory = section === "inventory"
  const sectionLabel = isSales
    ? "Sales"
    : isFinance
      ? "Money"
      : isInventory
        ? "Inventory"
        : "Purchasing"
  const primaryItems = isInventory
    ? items.filter((item) => INVENTORY_PRIMARY_PATHS.has(item.to))
    : items
  const overflowItems = isInventory
    ? items.filter((item) => !INVENTORY_PRIMARY_PATHS.has(item.to))
    : []
  const overflowActive = overflowItems.some((item) =>
    pathIsActive(pathname, item.to)
  )
  const financeActions = MONEY_ACTIONS.filter(
    (action) =>
      FINANCE_QUICK_ACTION_IDS.has(action.id) &&
      (!action.requiresBooks || canRole(role, BOOKS_ROLES))
  )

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
        aria-label={`${sectionLabel} pages`}
        className="mobile-section-dock__tabs mobile-section-dock__glass"
      >
        {primaryItems.map((item) => {
          const active = pathIsActive(pathname, item.to)
          return (
            <Link
              key={item.to}
              to={item.to}
              aria-label={item.label}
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
                {item.label === "Purchase orders" ? (
                  <>
                    <span className="mobile-section-dock__label-full">
                      Purchase orders
                    </span>
                    <span className="mobile-section-dock__label-short">
                      Orders
                    </span>
                  </>
                ) : (
                  item.label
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
                  aria-label="More Inventory pages"
                  aria-current={overflowActive ? "page" : undefined}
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
                More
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
                    {item.label}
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
                aria-label="Create in Sales"
                onPointerEnter={warmSale}
                onFocus={warmSale}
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
                New sale
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => void navigate(newInvoiceLink())}>
                <HugeiconsIcon
                  icon={Invoice01Icon}
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
                New invoice
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => void navigate({ to: "/quotes/new", search: {} })}
              >
                <HugeiconsIcon
                  icon={FileDollarIcon}
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
                New quote
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : isFinance ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                aria-label="Create in Money"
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
                  {action.label}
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
                  New accounting period
                </DropdownMenuItem>
              </DropdownMenuGroup>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : isInventory ? (
        canRole(role, BOOKS_ROLES) ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  aria-label="Create in Inventory"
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
                <DropdownMenuItem
                  onClick={() =>
                    void navigate({ to: "/catalog", search: { create: true } })
                  }
                >
                  <HugeiconsIcon icon={GridViewIcon} aria-hidden="true" />
                  Add catalog item
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() =>
                    void navigate({
                      to: "/stocktakes",
                      search: { create: true },
                    })
                  }
                >
                  <HugeiconsIcon icon={Task01Icon} aria-hidden="true" />
                  Start stock count
                </DropdownMenuItem>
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
                    New stock correction
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem
                  onClick={() => void navigate({ to: "/transfers" })}
                >
                  <HugeiconsIcon
                    icon={DeliveryReturn01Icon}
                    aria-hidden="true"
                  />
                  New transfer
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                aria-label="Create in Purchasing"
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
              {items.map((item) => (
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
                  {item.to === "/purchase-orders"
                    ? "New purchase order"
                    : item.to === "/purchases"
                      ? "New purchase"
                      : "Start trade-in"}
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
  const { direction, setDirection } = useDirectionSetting()
  const { resolvedTheme, setTheme } = useTheme()
  const { preferences } = useAppearance()
  const {
    user,
    logout,
    isLoading: sessionLoading,
    isError: sessionError,
  } = useAuth()
  const settings = useQuery({
    queryKey: keys.settings,
    queryFn: fetchSettings,
    enabled: Boolean(user),
  })
  const navigate = useNavigate()
  const pathname = useRouterState({
    // The destination URL can change before its loader replaces the Outlet.
    // Keep workspace providers with the route that is still being rendered.
    select: (state) =>
      state.matches.at(-1)?.pathname ?? state.location.pathname,
  })
  const [settingsDialog, setSettingsDialog] = useState<{
    section: SettingsSection
    pathname: string
  } | null>(null)
  const settingsSection =
    settingsDialog?.pathname === pathname ? settingsDialog.section : null
  const openSettingsDialog = useCallback(
    (section: SettingsSection) => setSettingsDialog({ section, pathname }),
    [pathname]
  )
  useEffect(() => {
    if (!settingsDialog || settingsDialog.pathname === pathname) return
    let active = true
    queueMicrotask(() => {
      if (active) setSettingsDialog(null)
    })
    return () => {
      active = false
    }
  }, [pathname, settingsDialog])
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
    pathname === "/trade-ins" ||
    pathname === "/check" ||
    pathname.startsWith("/documents/") ||
    pathname.startsWith("/devices/") ||
    pathname === "/parties" ||
    pathname.startsWith("/parties/") ||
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
  const salesSection = NAV_ENTRIES.find(
    (entry): entry is NavSection =>
      entry.kind === "section" && entry.id === "sales"
  )
  const purchasingSection = NAV_ENTRIES.find(
    (entry): entry is NavSection =>
      entry.kind === "section" && entry.id === "purchasing"
  )
  const inventorySection = NAV_ENTRIES.find(
    (entry): entry is NavSection =>
      entry.kind === "section" && entry.id === "inventory"
  )
  const financeSection = NAV_ENTRIES.find(
    (entry): entry is NavSection =>
      entry.kind === "section" && entry.id === "finance"
  )
  const salesItems =
    salesSection?.items.filter((item) =>
      user
        ? canAccessDestination(item, user.role, settings.data?.capabilities)
        : false
    ) ?? []
  const purchasingItems =
    purchasingSection?.items.filter((item) =>
      user
        ? canAccessDestination(item, user.role, settings.data?.capabilities)
        : false
    ) ?? []
  const inventoryItems =
    inventorySection?.items.filter((item) =>
      user
        ? canAccessDestination(item, user.role, settings.data?.capabilities)
        : false
    ) ?? []
  const financeItems =
    financeSection?.items.filter((item) =>
      user
        ? canAccessDestination(item, user.role, settings.data?.capabilities)
        : false
    ) ?? []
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
    rtl,
    dark,
    onDirection: (checked: boolean) => setDirection(checked ? "rtl" : "ltr"),
    onTheme: () => setTheme(dark ? "light" : "dark"),
  }

  return (
    <TooltipProvider>
      {isPublicEntry(pathname) ||
      (pathname === "/onboarding" && Boolean(user)) ? (
        <div className="min-h-svh bg-background text-foreground">
          <SkipLink />
          <main id="main" tabIndex={-1}>
            {children}
          </main>
        </div>
      ) : user ? (
        <SidebarProvider
          open={sidebarState.open}
          onOpenChange={(open) =>
            setSidebarState((current) => ({ ...current, open }))
          }
        >
          <SettingsDialogContext value={openSettingsDialog}>
            <SaleWorkspaceProvider>
              <SkipLink />
              <AppSidebar
                role={user.role}
                rtl={rtl}
                dark={dark}
                username={user.username}
                shopName={settings.data?.shop_name}
                capabilities={settings.data?.capabilities}
                onDirection={chrome.onDirection}
                onTheme={setTheme}
                onOpenSettings={openSettingsDialog}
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
              {settingsSection ? (
                <Suspense fallback={null}>
                  <SettingsWorkspace
                    open
                    initialSection={settingsSection}
                    onOpenChange={(open) => {
                      if (!open) setSettingsDialog(null)
                    }}
                  />
                </Suspense>
              ) : null}
              <CommandPaletteMount />
            </SaleWorkspaceProvider>
          </SettingsDialogContext>
        </SidebarProvider>
      ) : (
        <div className="flex min-h-svh flex-col bg-background text-foreground">
          <SkipLink />
          <header className="no-print border-b border-border">
            <div className="flex items-center gap-2 px-4 py-3">
              <p className="font-heading text-lg font-semibold tracking-tight">
                Khanect Kawave
              </p>
              <Badge variant="outline">Sign in</Badge>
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

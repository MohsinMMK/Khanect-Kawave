import { jobLabel, jobRole, onlyPage } from "@/lib/jobs"
import { flushSync } from "react-dom"
import { SidebarAccountMenu } from "@/components/sidebar-account-menu"
import { SidebarShopMenu } from "@/components/sidebar-shop-menu"
import { subscribeGettingStarted } from "@/components/getting-started-bus"
import { useNewSale } from "@/features/sell/use-new-sale"
import type { GettingStartedGuide as LoadedGuide } from "@/components/getting-started-guide"
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ComponentType,
  type ReactNode,
} from "react"
import { Link, useNavigate, useRouterState } from "@tanstack/react-router"
import {
  Add01Icon,
  ArrowDown01Icon,
  Cancel01Icon,
  MoreHorizontalIcon,
  PinIcon,
  SearchIcon,
  ViewIcon,
  ViewOffIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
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
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { usesCommandKey } from "@/features/sales-documents/use-editor-shortcuts"
import {
  matchSections,
  SECTION_GROUP_LABELS,
  useSettingsSections,
} from "@/features/settings/settings-sections"
import { SearchField } from "@/components/search-field"
import { useSettingsSearchShortcut } from "@/components/settings-search-shortcut"
import { loadMessages, useT } from "@/lib/i18n/i18n"
import {
  PIN_TARGET_PAGE,
  useNavMemory,
  usePinTarget,
} from "@/components/nav-memory"
import { useNavAttention } from "@/components/nav-attention"
import { NavAttentionDot } from "@/components/nav-attention-dot"
import {
  pinLabel,
  showUndoToast,
  useNavPinActions,
  useNavSidebarActions,
} from "@/components/nav-pin-actions"
import { HeaderBand } from "@/components/header-band"
import { SidebarTitle } from "@/components/sidebar-title"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { BOOKS_ROLES, canRole } from "@/lib/roles"
import type { Job, RetailCapabilities } from "@/lib/types"
import { AttentionText } from "@/components/nav-attention-dot"
import { SalesCreateItems } from "@/components/sales-create-items"
import { SellPanelGroup } from "@/components/sell-panel-group"
import {
  NAV_PANELS,
  type NavDestination,
  type NavPanel,
  type PanelId,
  canAccessDestination,
  focusHiddenMenu,
  focusPanelAction,
  groupRowId,
  isFullPagePath,
  navEntryIsCurrent,
  navMemoryIcon,
  navMemoryLabel,
  pageRowId,
  panelDestinations,
  panelForPath,
  pathIsActive,
  pathIsInPanelGroup,
  pinPath,
} from "@/components/shell-nav"
import {
  FoldingGroup,
  GroupMenu,
  PanelGroupLabel,
  SidebarContextMenu,
  SidebarHiddenMenu,
} from "@/components/sidebar-groups"
import {
  NavMemoryButton,
  NavMemoryRow,
  PinnedList,
  type PinnedRow,
} from "@/components/sidebar-pins"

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

/** Pins Home shows before "Show all". */
const HOME_PINS_SHOWN = 6

export function AppSidebar({
  role,
  rtl,
  userId,
  username,
  email,
  shopName,
  shopLogo,
  features,
  onSignOut,
}: {
  role: Job
  rtl: boolean
  userId: string
  username: string
  /** The sign-in email under the name in the account row. */
  email?: string | null
  shopName?: string
  shopLogo?: string | null
  features: RetailCapabilities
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
      destinations.some((item) => canAccessDestination(item, role, features))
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
      canAccessDestination(item, role, features)
    )
  )
  // A rail icon dots when any page of its section does, even one the person
  // hid from the list.
  const panelNeedsAttention = (panel: NavPanel) =>
    panelDestinations(panel).some(
      (item) =>
        attention.has(item.to) && canAccessDestination(item, role, features)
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
    canAccessDestination(item, role, features)
  )
  const accessibleGroupItems =
    shownPanel.group?.items.filter((item) =>
      canAccessDestination(item, role, features)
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
        canAccessDestination(item, role, features) &&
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
  const { groups: allSettingsGroups, visible: visibleSettingsSections } =
    useSettingsSections()
  // Settings panel's Quick search (owner decision, 12 Dec 2026): filters the
  // pages by name and description as you type.
  const [settingsQuery, setSettingsQuery] = useState("")
  const settingsSearchRef = useRef<HTMLInputElement>(null)
  const settingsGroups = allSettingsGroups
    .map((group) => ({
      ...group,
      sections: matchSections(group.sections, settingsQuery, t),
    }))
    .filter((group) => group.sections.length > 0)
  const settingsSearchShown = shownPanel.id === "settings" && !folded
  useSettingsSearchShortcut(settingsSearchShown && !isMobile, settingsSearchRef)
  // The descriptions Quick search matches load with the Settings text, which
  // the panel may show before any Settings page has opened.
  useEffect(() => {
    if (settingsSearchShown) loadMessages("settings").catch(() => undefined)
  }, [settingsSearchShown])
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

  // Search finds records a person with one page cannot open.
  const searchButton = onlyPage(role) ? null : (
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
  } | null = onlyPage(role)
    ? null
    : shownPanel.id === "home" || shownPanel.id === "sales"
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
          {/* A new page says so until it is the one on screen. */}
          {/* The space keeps the name "Agents New", not "AgentsNew". */}
          {item.badge === "new" && !active ? " " : null}
          {item.badge === "new" && !active ? (
            <Badge variant="new" size="sm" className="ms-auto">
              {t("nav.badgeNew")}
            </Badge>
          ) : null}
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
              {/* Settings shows its name and a Quick search over its pages
                  (owner decision, 12 Dec 2026); other panels keep the name
                  for screen readers only. */}
              <SidebarTitle
                id="sidebar-panel-title"
                className={
                  settingsSearchShown ? "px-2 pt-1 text-lg" : "sr-only"
                }
              >
                {t(shownPanel.label)}
              </SidebarTitle>
              {settingsSearchShown ? (
                <SearchField
                  inputRef={settingsSearchRef}
                  type="search"
                  value={settingsQuery}
                  onValueChange={setSettingsQuery}
                  onKeyDown={(event) => {
                    if (event.key === "Escape" && settingsQuery) {
                      event.preventDefault()
                      setSettingsQuery("")
                    }
                  }}
                  placeholder={t("settings.quickSearch")}
                  aria-label={t("settings.quickSearchLabel")}
                  clearLabel={t("toolbar.clearSearch")}
                  shortcut={isMobile ? undefined : "/"}
                  className="mb-1"
                />
              ) : null}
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
                  settingsGroups.length === 0 ? (
                    <p
                      role="status"
                      className="px-4 py-2 text-sm text-muted-foreground"
                    >
                      {t("settings.noMatches", { query: settingsQuery.trim() })}
                    </p>
                  ) : (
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
                  )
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
                          servicesOn={features.immediate_services}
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
                detail={email || t(jobLabel(role))}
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
          role={jobRole(role)}
          features={features}
        />
      </Suspense>
    </>
  )
}

import { useNewSale } from "@/features/sell/use-new-sale"
import { useState, type ReactNode } from "react"
import { Link, useNavigate } from "@tanstack/react-router"
import { cn } from "cn"
import {
  Add01Icon,
  ArrowDown01Icon,
  ArrowUp01Icon,
  DeliveryReturn01Icon,
  GridViewIcon,
  Invoice01Icon,
  MoreHorizontalIcon,
  Settings02Icon,
  Task01Icon,
  DeliveryTruck01Icon,
  DragDropVerticalIcon,
  ViewIcon,
  ViewOffIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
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
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useSidebar } from "@/components/ui/sidebar"
import { MONEY_ACTIONS } from "@/features/money/money-model"
import { useT } from "@/lib/i18n/i18n"
import { useNavMemory, type DockLayout } from "@/components/nav-memory"
import { useNavAttention } from "@/components/nav-attention"
import { NavAttentionDot } from "@/components/nav-attention-dot"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { canRole } from "@/lib/roles"
import type { Role } from "@/lib/types"
import { AttentionText } from "@/components/nav-attention-dot"
import { SalesCreateItems } from "@/components/sales-create-items"
import {
  BOOKS_ROLES,
  type DockSection,
  FINANCE_QUICK_ACTION_LABELS,
  INVENTORY_PRIMARY_PATHS,
  type NavDestination,
  dockVisible,
  pathIsActive,
} from "@/components/shell-nav"

export function MobileSectionDock({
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

/** The dock's round + button and the menu of what it creates. */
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

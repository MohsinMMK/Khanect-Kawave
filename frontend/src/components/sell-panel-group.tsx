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
import { useEffect, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate, useRouterState } from "@tanstack/react-router"
import {
  Add01Icon,
  ArrowDown01Icon,
  ArrowUp01Icon,
  MoreHorizontalIcon,
  DashboardSquare01Icon,
  Layers01Icon,
  Wrench01Icon,
  DragDropVerticalIcon,
  ViewIcon,
  ViewOffIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"
import { useT } from "@/lib/i18n/i18n"
import {
  showUndoToast,
  useNavSidebarActions,
} from "@/components/nav-pin-actions"
import { sellSectionOf } from "@/components/shell-nav"
import { GroupMenu, PanelGroupLabel } from "@/components/sidebar-groups"

/**
 * Home's Sell group (owner decisions, 3 and 4 Dec 2026): the till's sections
 * as links into the Sell page. It reads the lists the app warms for a sale,
 * so it asks for nothing; a role that cannot sell never has them and sees no
 * group. People who edit the catalog arrange the sections for the whole shop
 * (drag, or Move up and down in a row's menu); everyone can hide sections
 * from their own sidebar and show them again from Hidden. Its heading is
 * the panel's lead (5 Dec 2026), with a "+" for a new section, brand or tag.
 */
export function SellPanelGroup({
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

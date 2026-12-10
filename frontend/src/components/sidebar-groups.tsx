import { useSellSections } from "@/features/sell/sell-section-order"
import { type ComponentProps, type ReactNode } from "react"
import { useRouterState } from "@tanstack/react-router"
import { cn } from "cn"
import {
  ArrowDown01Icon,
  MoreHorizontalIcon,
  Refresh01Icon,
  ViewIcon,
  ViewOffIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebarFolded,
} from "@/components/ui/sidebar"
import { useT } from "@/lib/i18n/i18n"
import { useNavSidebarActions } from "@/components/nav-pin-actions"
import {
  focusHiddenMenu,
  groupRowId,
  sellSectionOf,
} from "@/components/shell-nav"

/** A heading in the panel; a closed sidebar shows only the rows' icons. */
export function PanelGroupLabel({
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
export function FoldingGroup({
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
export function GroupMenu({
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

/**
 * The panel's one Hidden (n) row (9 Dec 2026), at its foot, only while
 * something is hidden. Its menu lists each hidden page, group and (on Home)
 * Sell section with a Show action, then Reset sidebar. The closed strip
 * leaves it out.
 */
export function SidebarHiddenMenu({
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
export function SidebarContextMenu({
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

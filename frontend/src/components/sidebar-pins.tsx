import { movedTo } from "@/features/sell/sell-catalog"
import { useSortableDrag } from "@/components/database/use-sortable-drag"
import { useEffect, useRef, useState, type ReactNode } from "react"
import { useNavigate, useRouterState } from "@tanstack/react-router"
import {
  ArrowDown01Icon,
  ArrowUp01Icon,
  Home01Icon,
  MoreHorizontalIcon,
  PencilEdit01Icon,
  PinOffIcon,
  DragDropVerticalIcon,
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
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar"
import { useT } from "@/lib/i18n/i18n"
import {
  NAV_MEMORY_LABEL_MAX,
  useNavMemory,
  type NavMemoryEntry,
} from "@/components/nav-memory"
import { useNavPinActions } from "@/components/nav-pin-actions"
import { Input } from "@/components/ui/input"
import { recordPeekTarget, useRecordPeek } from "@/components/record-peek-model"
import {
  focusPanelFirst,
  isPlainClick,
  navEntryIsCurrent,
  navMemoryIcon,
  navMemoryLabel,
  pinRowSelector,
} from "@/components/shell-nav"

/** A recent record; opens through the router on a plain click. */
export function NavMemoryRow({ entry }: { entry: NavMemoryEntry }) {
  return (
    <SidebarMenuItem>
      <NavMemoryButton entry={entry} />
    </SidebarMenuItem>
  )
}

/** A pinned or recent entry's button; opens through the router on a plain click. */
export function NavMemoryButton({ entry }: { entry: NavMemoryEntry }) {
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

export type PinnedRow = {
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
export function PinnedList({
  rows,
  after,
}: {
  rows: PinnedRow[]
  after?: ReactNode
}) {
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

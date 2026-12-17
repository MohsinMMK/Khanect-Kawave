import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react"
import { createPortal } from "react-dom"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowDown01Icon,
  ArrowRightDoubleIcon,
  ArrowUp01Icon,
  DragDropVerticalIcon,
  LockIcon,
  PlusSignIcon,
  ViewIcon,
  ViewOffIcon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseBarButton,
  DatabasePeekBand,
  DatabasePeekBody,
  DatabasePeekFooter,
  DatabasePeekPanel,
  DatabasePropertyHandle,
  DatabasePropertyLabel,
  DatabasePropertyValue,
  DatabaseTitleInput,
} from "@/components/ui/database"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { DiscardChangesDialog } from "@/components/leave-guard-dialog"
import { useSheetSaving } from "@/components/sheet-stack"
import { UnsavedLeaveGuard } from "@/components/unsaved-leave-guard"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"

import {
  columnHidden,
  columnLabel,
  viewColumns,
  isPanelAction,
  type DatabaseAddAction,
  type DatabaseEditStart,
  type DatabaseColumn,
} from "./database-model"
import { DatabaseTypeItems, MenuNameField } from "./database-column-menu"
import { DatabasePanelPopover } from "./database-property-panel"
import {
  RecordHistoryButton,
  type RecordHistorySource,
} from "./database-record-history"
import { renameColumn, type DatabaseViews } from "./use-database-views"
import { useSortableDrag } from "./use-sortable-drag"

/*
 * A record opened from a database, after Notion's side peek (DESIGN.md
 * "Database views"): the peek slides in beside the table, its band moves
 * between the view's rows, and its page draws the record's picture, a
 * large name, then one line per property. The properties are the table's
 * own columns in the same view: renaming, moving or hiding one here does
 * the same in the table, and each value is the column's own cell.
 */

/** A row id as a CSS attribute value, also where `CSS.escape` is missing. */
function escapeId(id: string) {
  return typeof CSS !== "undefined" && typeof CSS.escape === "function"
    ? CSS.escape(id)
    : id.replace(/["\\]/g, "\\$&")
}

/** Lets a peek opened from inside a page cover the peek that page is in. */
const PeekCoverContext = createContext<((covered: boolean) => void) | null>(
  null
)

/**
 * A record opened from inside a page (an invoice from a customer's
 * Documents): its peek goes over the page's own peek, which waits
 * underneath (`covered`) and shows again when this one closes. On a full
 * page there is nothing to cover and the peek simply opens beside it.
 */
export function DatabasePeekOver({
  open,
  children,
}: {
  /** A record is open in the peek given as children. */
  open: boolean
  children: ReactNode
}) {
  const cover = useContext(PeekCoverContext)
  useLayoutEffect(() => {
    if (!open || !cover) return
    cover(true)
    return () => cover(false)
  }, [open, cover])
  // Outside the page it was opened from, so it is not put out of reach
  // along with that page.
  return createPortal(children, document.body)
}

/** The side peek: a band of controls over a page that scrolls on its own. */
export function DatabasePeek({
  label,
  noun,
  ids,
  currentId,
  onSwitch,
  onClose,
  closing = false,
  closeDisabled = false,
  covered: coveredFromOutside = false,
  editedAt,
  history,
  actions,
  footer,
  unsaved,
  dirty = false,
  children,
}: {
  /** The page's name for screen readers, such as "Aisha, customer page". */
  label: string
  /** One record's word, for "Previous customer" and "Next customer". */
  noun: string
  /** The rows the view shows, in order; without them there is no previous or next. */
  ids?: readonly string[]
  currentId: string
  onSwitch?: (id: string) => void
  onClose: () => void
  /** Closed and sliding away (`useDatabasePeekExit`): it no longer reacts. */
  closing?: boolean
  /**
   * The page cannot be left yet (a save is running): Close is disabled and
   * Escape does nothing. Previous and Next still work.
   */
  closeDisabled?: boolean
  /**
   * A record opened from this page has its own peek over this one (an item
   * over its product): this page waits underneath, out of reach, and shows
   * again when that peek closes.
   */
  covered?: boolean
  /** When the record last changed, for "Edited 5 minutes ago". */
  editedAt?: string | null
  /** The record's history, opened from the band's History button. */
  history?: RecordHistorySource
  /** The band's end: the record's ⋯ menu and any other page actions. */
  actions?: ReactNode
  /** The page's own actions under the scrolling page, such as Print / PDF or Save changes. */
  footer?: ReactNode
  /** Said above the footer while the page holds changes not saved yet. */
  unsaved?: ReactNode
  /**
   * The page holds typed values nothing has saved (a new record's draft):
   * closing asks before discarding them.
   */
  dirty?: boolean
  children: ReactNode
}) {
  useSheetSaving(closeDisabled && !closing)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  // Discard was chosen for these values: the move that closes the page must
  // not ask again. The next draft asks as usual.
  const discardedRef = useRef(false)
  useEffect(() => {
    discardedRef.current = false
  }, [dirty, currentId])
  // A peek opened from inside this page covers it too (`DatabasePeekOver`).
  const [coveredFromInside, setCoveredFromInside] = useState(false)
  const covered = coveredFromOutside || coveredFromInside
  const close = closeDisabled
    ? () => {}
    : dirty
      ? () => setConfirmDiscard(true)
      : onClose
  const panelRef = useRef<HTMLElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const previousRef = useRef<HTMLButtonElement>(null)
  const nextRef = useRef<HTMLButtonElement>(null)
  // What opened the peek (a row's Open button, a card), to go back to.
  const openerRef = useRef<HTMLElement | null>(null)
  // Previous or Next was pressed: keeps the keyboard on the band.
  const pressedRef = useRef<"previous" | "next" | null>(null)
  const currentIdRef = useRef(currentId)
  const index = ids ? ids.indexOf(currentId) : -1
  const switching = Boolean(ids && onSwitch && index >= 0)

  /**
   * Gives the keyboard back to the register when the peek closes: the shown
   * record's row (its Open button), else what opened the peek, else the
   * views area when it takes focus. Focus the viewer moved elsewhere stays.
   */
  function returnFocus() {
    const active = document.activeElement
    const panel = panelRef.current
    if (
      active instanceof HTMLElement &&
      active !== document.body &&
      !panel?.contains(active)
    )
      return
    const row = document.querySelector<HTMLElement>(
      `[data-row="${escapeId(currentIdRef.current)}"] button[aria-label^="Open "]`
    )
    const opener = openerRef.current?.isConnected ? openerRef.current : null
    const frame = document.querySelector<HTMLElement>(
      "[data-slot=database-frame][tabindex]"
    )
    const target = row ?? opener ?? frame
    target?.focus()
  }
  const returnFocusRef = useRef(returnFocus)
  useLayoutEffect(() => {
    returnFocusRef.current = returnFocus
    currentIdRef.current = currentId
  })

  // The peek takes focus when it opens, so the keyboard carries on inside
  // it; what had focus is remembered for when it closes.
  useEffect(() => {
    const active = document.activeElement
    const panel = panelRef.current
    // A new record's page opens with its name focused: that stays.
    if (!panel?.contains(active)) {
      if (active instanceof HTMLElement && active !== document.body)
        openerRef.current = active
      panel?.focus({ preventScroll: true })
    }
    // Taken away without closing first (the register left the screen).
    return () => returnFocusRef.current()
  }, [])

  // Another row opened while the peek was open becomes the way back.
  useEffect(() => {
    const active = document.activeElement
    if (
      active instanceof HTMLElement &&
      active !== document.body &&
      !panelRef.current?.contains(active)
    )
      openerRef.current = active
  }, [currentId])

  // Focus lost to the page itself (a button that was pressed went away, such
  // as "Show everything") must not strand Escape: it closes the peek too.
  const onCloseRef = useRef(close)
  useLayoutEffect(() => {
    onCloseRef.current = close
  })
  useEffect(() => {
    if (closing || covered) return
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        event.target === document.body
      )
        onCloseRef.current()
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [closing, covered])

  // Shown again after the peek over it closed: the keyboard comes back to
  // where it was on this page.
  const lastFocusRef = useRef<HTMLElement | null>(null)
  const wasCoveredRef = useRef(false)
  useEffect(() => {
    const was = wasCoveredRef.current
    wasCoveredRef.current = covered
    if (!was || covered || document.activeElement !== document.body) return
    const last = lastFocusRef.current?.isConnected ? lastFocusRef.current : null
    ;(last ?? panelRef.current)?.focus({ preventScroll: true })
  }, [covered])

  // Closing hands the keyboard back at once, not after the slide.
  useEffect(() => {
    if (closing) returnFocusRef.current()
  }, [closing])

  // Each record opens at its top, not where the last one was scrolled to.
  // Previous or Next keeps focus; at the first or last record that button
  // is disabled, so focus moves to the other one (or the peek itself).
  useLayoutEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0
    const pressed = pressedRef.current
    pressedRef.current = null
    // A saved new record's page replaced the form that had focus.
    if (!pressed && document.activeElement === document.body)
      panelRef.current?.focus({ preventScroll: true })
    if (!pressed) return
    const own = pressed === "previous" ? previousRef.current : nextRef.current
    const other = pressed === "previous" ? nextRef.current : previousRef.current
    const target =
      own && !own.disabled
        ? own
        : other && !other.disabled
          ? other
          : panelRef.current
    if (target && document.activeElement !== target)
      target.focus({ preventScroll: true })
  }, [currentId])

  function switchTo(direction: "previous" | "next") {
    if (!ids || !onSwitch) return
    const id = ids[direction === "previous" ? index - 1 : index + 1]
    if (!id) return
    pressedRef.current = direction
    onSwitch(id)
  }

  return (
    <DatabasePeekPanel
      ref={panelRef}
      aria-label={label}
      aria-hidden={closing || covered || undefined}
      inert={closing || covered}
      closing={closing}
      onFocusCapture={(event) => {
        if (panelRef.current?.contains(event.target))
          lastFocusRef.current = event.target
      }}
      onKeyDown={(event) => {
        // Escape closes the peek, unless a field or menu used it first. A
        // menu's button keeps the focus for a moment after a click opens
        // it; that Escape only closes the menu.
        const target = event.target as HTMLElement
        if (
          event.key === "Escape" &&
          !event.defaultPrevented &&
          panelRef.current?.contains(target) &&
          !target.closest('[aria-expanded="true"]')
        ) {
          close()
        }
      }}
    >
      <DatabasePeekBand>
        <DatabaseBarButton
          aria-label="Close"
          disabled={closeDisabled}
          onClick={close}
        >
          <HugeiconsIcon
            icon={ArrowRightDoubleIcon}
            className="rtl:-scale-x-100"
            aria-hidden="true"
          />
        </DatabaseBarButton>
        {switching && ids && onSwitch ? (
          <>
            <DatabaseBarButton
              ref={previousRef}
              aria-label={`Previous ${noun}`}
              disabled={index <= 0}
              onClick={() => switchTo("previous")}
            >
              <HugeiconsIcon icon={ArrowUp01Icon} aria-hidden="true" />
            </DatabaseBarButton>
            <DatabaseBarButton
              ref={nextRef}
              aria-label={`Next ${noun}`}
              disabled={index >= ids.length - 1}
              onClick={() => switchTo("next")}
            >
              <HugeiconsIcon icon={ArrowDown01Icon} aria-hidden="true" />
            </DatabaseBarButton>
          </>
        ) : null}
        <span className="flex-1" />
        {editedAt ? <EditedAgo at={editedAt} /> : null}
        {history ? <RecordHistoryButton {...history} /> : null}
        {actions}
      </DatabasePeekBand>
      <DatabasePeekBody ref={bodyRef}>
        <PeekCoverContext.Provider value={setCoveredFromInside}>
          {children}
        </PeekCoverContext.Provider>
      </DatabasePeekBody>
      {footer || unsaved ? (
        <DatabasePeekFooter unsaved={unsaved}>{footer}</DatabasePeekFooter>
      ) : null}
      <DiscardChangesDialog
        open={confirmDiscard}
        onKeepEditing={() => setConfirmDiscard(false)}
        onDiscard={() => {
          setConfirmDiscard(false)
          discardedRef.current = true
          onClose()
        }}
        description="What you typed will be cleared."
      />
      {dirty && !closing ? (
        <UnsavedLeaveGuard
          replaceable
          unsaved={!closeDisabled}
          isDiscarded={() => discardedRef.current}
        />
      ) : null}
    </DatabasePeekPanel>
  )
}

const MINUTE = 60_000

/** "Edited just now", "Edited 5 minutes ago", "Edited yesterday". */
function editedAgo(at: string, now = Date.now()) {
  const then = Date.parse(at)
  if (!Number.isFinite(then)) return ""
  const minutes = Math.max(0, Math.round((now - then) / MINUTE))
  if (minutes < 1) return "Edited just now"
  const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" })
  if (minutes < 60) return `Edited ${relative.format(-minutes, "minute")}`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `Edited ${relative.format(-hours, "hour")}`
  return `Edited ${relative.format(-Math.round(hours / 24), "day")}`
}

function EditedAgo({ at }: { at: string }) {
  const words = editedAgo(at)
  return words ? (
    <span className="me-1 hidden truncate text-xs text-muted-foreground sm:inline">
      {words}
    </span>
  ) : null
}

/**
 * The page's head: the record's picture (`leading`), then its large name,
 * edited in place. It saves when left or on Enter; Escape puts back the
 * saved name; a failed save says why and puts it back too.
 */
export function DatabasePageTitle({
  leading,
  value,
  label,
  placeholder = "Untitled",
  onSave,
  after,
}: {
  leading?: ReactNode
  value: string
  /** The name's field label, such as "Customer name". */
  label: string
  placeholder?: string
  onSave?: (next: string) => Promise<unknown> | void
  /** Beside the name, such as an Archived badge. */
  after?: ReactNode
}) {
  const [draft, setDraft] = useState<string | null>(null)

  function save() {
    if (draft === null) return
    const next = draft.trim()
    if (next === value.trim() || !onSave) {
      setDraft(null)
      return
    }
    Promise.resolve(onSave(next))
      .then(() => setDraft(null))
      .catch((error: unknown) => {
        toast.error(
          error instanceof Error ? error.message : "That did not save."
        )
        setDraft(null)
      })
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape" && draft !== null) {
      // Keeps the peek open: this Escape only puts the name back.
      event.preventDefault()
      setDraft(null)
    } else if (event.key === "Enter") {
      event.preventDefault()
      event.currentTarget.blur()
    }
  }

  return (
    <div className="group/title flex flex-col gap-1 ps-6">
      {leading ? <div className="flex pb-1">{leading}</div> : null}
      <div className="flex min-w-0 items-center gap-2">
        <DatabaseTitleInput
          value={draft ?? value}
          aria-label={label}
          placeholder={placeholder}
          readOnly={!onSave}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={save}
          onKeyDown={onKeyDown}
        />
        {after}
      </div>
    </div>
  )
}

/**
 * The record's properties: the view's shown columns after the title, each
 * a line of drag handle, label (opening rename, move and hide) and the
 * column's own cell. "Add a property" shows a hidden column again, and
 * "N hidden properties" folds the hidden ones away with their values.
 */
export function DatabaseProperties<R>({
  row,
  columns,
  views,
  label,
  idPrefix,
  addNew,
}: {
  row: R
  columns: readonly DatabaseColumn<R>[]
  views: DatabaseViews
  /** The list's name for screen readers, such as "Customer details". */
  label: string
  idPrefix: string
  /**
   * Brand-new properties this record can take, such as a product's
   * specification or one the shop adds itself: "Add a property" offers
   * them after the hidden ones.
   */
  addNew?: DatabaseAddAction | readonly (DatabaseAddAction | undefined)[]
}) {
  const adds = (Array.isArray(addNew) ? addNew : [addNew]).filter(
    (action): action is DatabaseAddAction => Boolean(action)
  )
  // The add menu, and New property's panel opened in its place.
  const [addOpen, setAddOpen] = useState(false)
  // The open panel's label; its action is read from this render's adds so
  // it sees the properties as they are now, not as when it opened.
  const [addPanelLabel, setAddPanelLabel] = useState<string | null>(null)
  const addPanel =
    adds
      .filter(isPanelAction)
      .find((action) => action.label === addPanelLabel) ?? null
  const addRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [showHidden, setShowHidden] = useState(false)
  const view = views.active
  const shownColumns = viewColumns(columns, view)
  const title = shownColumns.find((column) => column.title)
  const shown = shownColumns.filter((column) => !column.title)
  const shownIds = shown.map((column) => column.id)
  const hidden = columns
    .filter((column) => columnHidden(column, view))
    .map((column) => ({ ...column, label: columnLabel(column, view) }))

  /** Every shown column, the title first, as the table's moves expect. */
  function withTitle(ids: readonly string[]) {
    return title ? [title.id, ...ids] : [...ids]
  }

  const drag = useSortableDrag<string>({
    axis: "y",
    keys: shownIds,
    getGroup: (key) =>
      Array.from(
        listRef.current?.querySelectorAll<HTMLElement>(
          `[data-row="${CSS.escape(key)}"]`
        ) ?? []
      ),
    onDrop: (key, to, within) => {
      const next = within.filter((id) => id !== key)
      next.splice(to, 0, key)
      views.setOrder(withTitle(next))
    },
  })

  function moveBy(id: string, step: -1 | 1) {
    views.moveColumn(id, step, withTitle(shownIds))
  }

  const hiddenListId = `${idPrefix}-hidden`

  return (
    <div className="flex flex-col">
      <div
        ref={listRef}
        role="list"
        aria-label={label}
        className={cn("flex flex-col gap-0.5", drag.heldKey && "select-none")}
      >
        {shown.map((column, index) => (
          <PropertyRow
            key={column.id}
            row={row}
            column={column}
            views={views}
            first={index === 0}
            last={index === shown.length - 1}
            held={drag.heldKey === column.id}
            anyHeld={drag.heldKey !== null}
            onHandlePointerDown={(event) => drag.start(event, column.id)}
            onMove={(step) => moveBy(column.id, step)}
          />
        ))}
      </div>

      {hidden.length || adds.length ? (
        // Built like a row: the gutter, then a label-wide cell.
        <div ref={addRef} className="mt-0.5 flex">
          <span aria-hidden="true" className="w-6 shrink-0" />
          <DropdownMenu open={addOpen} onOpenChange={setAddOpen}>
            <DropdownMenuTrigger
              render={
                <DatabasePropertyLabel className="w-auto min-w-30 md:min-w-40" />
              }
            >
              <HugeiconsIcon icon={PlusSignIcon} aria-hidden="true" />
              <span className="truncate">Add a property</span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              {hidden.length ? (
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Add a property</DropdownMenuLabel>
                  {hidden.map((column) => (
                    <DropdownMenuItem
                      key={column.id}
                      onClick={() => views.toggleHidden(column.id)}
                    >
                      <HugeiconsIcon icon={column.icon} aria-hidden="true" />
                      {column.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              ) : null}
              {adds.length ? (
                <>
                  {hidden.length ? <DropdownMenuSeparator /> : null}
                  <DropdownMenuGroup>
                    {adds.map((action) => (
                      <DropdownMenuItem
                        key={action.label}
                        onClick={() => {
                          if (isPanelAction(action))
                            setAddPanelLabel(action.label)
                          else action.onSelect()
                        }}
                      >
                        <HugeiconsIcon icon={PlusSignIcon} aria-hidden="true" />
                        {action.label}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuGroup>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
          <DatabasePanelPopover
            anchor={addRef}
            open={addPanel !== null}
            label={addPanel?.label ?? "New property"}
            onClose={() => setAddPanelLabel(null)}
          >
            {addPanel
              ? addPanel.panel({
                  onClose: () => setAddPanelLabel(null),
                  onBack: () => {
                    setAddPanelLabel(null)
                    setAddOpen(true)
                  },
                })
              : null}
          </DatabasePanelPopover>
        </div>
      ) : null}

      {hidden.length ? (
        <>
          <div className="mt-0.5 flex">
            <span aria-hidden="true" className="w-6 shrink-0" />
            <DatabasePropertyLabel
              className="w-auto min-w-30 md:min-w-40"
              aria-expanded={showHidden}
              aria-controls={showHidden ? hiddenListId : undefined}
              onClick={() => setShowHidden((open) => !open)}
            >
              <HugeiconsIcon
                icon={ArrowDown01Icon}
                className={cn(
                  "transition-transform duration-(--duration-quick)",
                  showHidden && "rotate-180"
                )}
                aria-hidden="true"
              />
              <span className="truncate">
                {hidden.length} hidden{" "}
                {hidden.length === 1 ? "property" : "properties"}
              </span>
            </DatabasePropertyLabel>
          </div>
          {showHidden ? (
            <div
              id={hiddenListId}
              role="list"
              aria-label="Hidden properties"
              className="mt-0.5 flex flex-col gap-0.5"
            >
              {hidden.map((column) => (
                <PropertyRow
                  key={column.id}
                  row={row}
                  column={column}
                  views={views}
                  tucked
                />
              ))}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  )
}

function PropertyRow<R>({
  row,
  column,
  views,
  first = false,
  last = false,
  held = false,
  anyHeld = false,
  onHandlePointerDown,
  onMove,
  tucked = false,
}: {
  row: R
  column: DatabaseColumn<R>
  views: DatabaseViews
  first?: boolean
  last?: boolean
  /** This row is the one being dragged. */
  held?: boolean
  /** Some row is being dragged: the others stop reacting to hover. */
  anyHeld?: boolean
  onHandlePointerDown?: (event: PointerEvent<HTMLButtonElement>) => void
  onMove?: (step: -1 | 1) => void
  /** Under "N hidden properties": hidden from the view, so it cannot move. */
  tucked?: boolean
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  // Edit property's panel, open where the label's menu was. It changes
  // the property itself, for every record, as Notion's does.
  const [editing, setEditing] = useState<{ start?: DatabaseEditStart } | null>(
    null
  )
  const labelRef = useRef<HTMLDivElement>(null)
  const onEdit = column.edit
    ? (start?: DatabaseEditStart) => {
        setMenuOpen(false)
        setEditing({ start })
      }
    : undefined

  function handleKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "ArrowUp") {
      event.preventDefault()
      onMove?.(-1)
    } else if (event.key === "ArrowDown") {
      event.preventDefault()
      onMove?.(1)
    }
  }

  return (
    <div
      data-row={column.id}
      role="listitem"
      className={cn(
        "group/row relative flex min-h-9 items-start rounded-md md:min-h-8",
        // Held like Notion: a see-through copy rides over its neighbours.
        held && "z-10 opacity-50",
        anyHeld && !held && "pointer-events-none"
      )}
    >
      {tucked ? (
        <span aria-hidden="true" className="w-6 shrink-0" />
      ) : (
        <DatabasePropertyHandle
          held={held}
          aria-label={`Move ${column.label}. Drag, or use the arrow keys.`}
          onPointerDown={onHandlePointerDown}
          onKeyDown={handleKey}
        >
          <HugeiconsIcon icon={DragDropVerticalIcon} aria-hidden="true" />
        </DatabasePropertyHandle>
      )}

      <div ref={labelRef} className="w-30 shrink-0 md:w-40">
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownMenuTrigger
            render={<DatabasePropertyLabel title={column.valueLock} />}
          >
            <HugeiconsIcon icon={column.icon} aria-hidden="true" />
            <span className="truncate">{column.label}</span>
            {column.valueLock ? (
              <HugeiconsIcon
                icon={LockIcon}
                className="size-3 shrink-0 text-muted-foreground/72"
                aria-label={column.valueLock}
              />
            ) : null}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-60">
            {/* A locked column keeps its own name and always shows. */}
            {column.locked ? null : (
              <MenuNameField
                icon={column.icon}
                defaultValue={column.label}
                label="Property name"
                onSave={(name) => renameColumn(views, column, name)}
                onDone={() => setMenuOpen(false)}
              />
            )}
            <DatabaseTypeItems column={column} onEdit={onEdit} />
            {tucked || !onMove ? null : (
              <>
                {column.locked ? null : <DropdownMenuSeparator />}
                <DropdownMenuItem disabled={first} onClick={() => onMove(-1)}>
                  <HugeiconsIcon icon={ArrowUp01Icon} aria-hidden="true" />
                  Move up
                </DropdownMenuItem>
                <DropdownMenuItem disabled={last} onClick={() => onMove(1)}>
                  <HugeiconsIcon icon={ArrowDown01Icon} aria-hidden="true" />
                  Move down
                </DropdownMenuItem>
              </>
            )}
            {column.locked ? null : (
              <>
                {tucked || !onMove ? <DropdownMenuSeparator /> : null}
                <DropdownMenuItem onClick={() => views.toggleHidden(column.id)}>
                  <HugeiconsIcon
                    icon={tucked ? ViewIcon : ViewOffIcon}
                    aria-hidden="true"
                  />
                  {tucked ? "Show in table" : "Hide"}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {column.edit ? (
          <DatabasePanelPopover
            anchor={labelRef}
            open={editing !== null}
            label={column.edit.label}
            onClose={() => setEditing(null)}
          >
            {editing
              ? column.edit.panel({
                  start: editing.start,
                  onReplace: views.replaceColumn,
                  onClose: () => setEditing(null),
                  onBack: () => {
                    setEditing(null)
                    setMenuOpen(true)
                  },
                })
              : null}
          </DatabasePanelPopover>
        ) : null}
      </div>

      {/* The column's own cell: reads as text until it is used. */}
      <DatabasePropertyValue>{column.cell(row, true)}</DatabasePropertyValue>
    </div>
  )
}

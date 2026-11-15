import {
  createContext,
  useContext,
  useId,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowRight01Icon, LockIcon } from "@hugeicons/core-free-icons"

import {
  DatabaseBody,
  DatabaseCardButton,
  DatabaseCardFrame,
  DatabaseCardGrid,
  DatabaseCardMenuButton,
  DatabaseLane,
  DatabaseListRow,
  DatabaseNewButton,
} from "@/components/ui/database"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { toast } from "@/lib/toast"

import { OptionChip } from "./database-cells"
import {
  collapseKey,
  groupRows,
  previewOf,
  viewColumns,
  type DatabaseColumn,
  type DatabaseGroup,
  type DatabaseOption,
} from "./database-model"
import { GroupHeading } from "./database-table"
import type { DatabaseViews } from "./use-database-views"

/*
 * The board, gallery and list layouts of a database view, after Notion's.
 * They show the rows the view's search, filters and sort leave, read only;
 * pressing a card or row opens it, where it is edited. The view's
 * Properties choose what shows under each name, and its Group splits the
 * gallery and list into folding sections. A board card dragged to another
 * column takes that column's value; its "Move to" menu does the same from
 * the keyboard. A grouping without `move` locks the board.
 */

/** What a card or list row leads with; the view's properties follow. */
export type DatabaseFace = {
  title: string
  /** Beside the name, such as an avatar. */
  leading?: ReactNode
  /** Under the name, such as a phone number. */
  subtitle?: ReactNode
  /** A photo across the top of a gallery card. */
  cover?: ReactNode
  /** Archived or otherwise out of use: shown faded. */
  muted?: boolean
}

type LayoutProps<R> = {
  views: DatabaseViews
  columns: readonly DatabaseColumn<R>[]
  rowId: (row: R) => string
  face: (row: R) => DatabaseFace
  /** Leave out when a row has nothing to open (a read-only report). */
  onOpen?: (row: R) => void
  peekId?: string | null
  selected?: readonly string[]
}

/** The shown properties of a row, without the name. */
function shownProperties<R>(
  columns: readonly DatabaseColumn<R>[],
  views: DatabaseViews
) {
  return viewColumns(columns, views.active).filter((column) => !column.title)
}

/** The properties as chips and short lines on a card. */
function CardProperties<R>({
  columns,
  row,
}: {
  columns: readonly DatabaseColumn<R>[]
  row: R
}) {
  const items = columns
    .map((column) => ({ column, preview: previewOf(column, row) }))
    .filter((item) => item.preview !== null && item.preview !== "")
  if (!items.length) return null
  return (
    <span className="flex flex-col gap-1 text-xs">
      {items.map(({ column, preview }) => (
        <span key={column.id} className="flex min-w-0 items-center gap-1.5">
          <span className="sr-only">{column.label}: </span>
          <span className="min-w-0 truncate">{preview}</span>
        </span>
      ))}
    </span>
  )
}

/** One card, on a board or in a gallery. */
function Card<R>({
  row,
  face,
  properties,
  onOpen,
  peeked,
  selected,
  draggable,
  onDragStart,
  menu,
}: {
  row: R
  face: DatabaseFace
  properties: readonly DatabaseColumn<R>[]
  onOpen?: () => void
  peeked: boolean
  selected: boolean
  draggable?: boolean
  onDragStart?: (event: DragEvent<HTMLElement>) => void
  menu?: ReactNode
}) {
  return (
    <DatabaseCardFrame
      selected={selected}
      peeked={peeked}
      muted={face.muted}
      movable={draggable}
      draggable={draggable}
      onDragStart={onDragStart}
    >
      <DatabaseCardButton
        readOnly={!onOpen}
        aria-label={onOpen ? `Open ${face.title || "Untitled"}` : undefined}
        aria-current={peeked || undefined}
        onClick={onOpen}
      >
        {face.cover}
        <span className="flex min-w-0 items-center gap-2 pe-6">
          {face.leading}
          <span className="flex min-w-0 flex-col">
            <bdi dir="auto" className="truncate text-sm font-medium">
              {face.title || "Untitled"}
            </bdi>
            {face.subtitle ? (
              <span className="truncate text-xs text-muted-foreground">
                {face.subtitle}
              </span>
            ) : null}
          </span>
        </span>
        <CardProperties columns={properties} row={row} />
      </DatabaseCardButton>
      {menu}
    </DatabaseCardFrame>
  )
}

/* ---------------------------------------------------------------- board */

type BoardContextValue = {
  group: DatabaseGroup<unknown>
  options: readonly DatabaseOption[]
  dragged: { current: { row: unknown; from: string } | null }
  move: (row: unknown, to: string) => void
}

const BoardContext = createContext<BoardContextValue | null>(null)

const DRAG_TYPE = "application/x-kawave-card"

/**
 * A board: one lane per value of `group`, given as `DatabaseBoardLane`
 * children so a page can load each lane on its own.
 */
export function DatabaseBoard<R>({
  group,
  label,
  children,
  after,
  hint,
}: {
  group: DatabaseGroup<R>
  label: string
  children: ReactNode
  /** Below the lanes, inside the same padding: such as "Load more". */
  after?: ReactNode
  /** Screen-reader words for the board; the move hint by default. */
  hint?: string
}) {
  const dragged = useRef<{ row: unknown; from: string } | null>(null)
  const hintId = useId()
  const value: BoardContextValue = {
    group: group as DatabaseGroup<unknown>,
    options: group.options,
    dragged,
    move: (row, to) => {
      const { move } = group
      if (!move || group.of(row as R) === to) return
      // `then` also catches a move that throws before returning a promise.
      Promise.resolve()
        .then(() => move(row as R, to))
        .catch((error: unknown) =>
          toast.error(
            error instanceof Error ? error.message : "That did not move."
          )
        )
    },
  }
  return (
    <BoardContext value={value}>
      {/* The frame scrolls the lanes sideways, padded like the table. */}
      <DatabaseBody className="w-max min-w-full">
        <div
          role="group"
          aria-label={label}
          aria-describedby={hint || group.move ? hintId : undefined}
          className="flex items-start gap-3"
        >
          {children}
        </div>
        {hint || group.move ? (
          <p id={hintId} className="sr-only">
            {hint ??
              `Drag a card to another ${group.label.toLowerCase()} to move it, or use the card's move menu.`}
          </p>
        ) : null}
        {after}
      </DatabaseBody>
    </BoardContext>
  )
}

export function DatabaseBoardLane<R>({
  option,
  rows,
  count,
  onNew,
  newLabel = "New",
  footer,
  empty,
  ...layout
}: Omit<LayoutProps<R>, "views" | "columns"> & {
  views: DatabaseViews
  columns: readonly DatabaseColumn<R>[]
  option: DatabaseOption
  rows: readonly R[]
  /** The lane's full count when it loads in pages. */
  count?: number
  onNew?: () => void
  newLabel?: string
  /** Under the cards, such as Load more. */
  footer?: ReactNode
  /** Said when the lane has no cards. */
  empty?: string
}) {
  const board = useContext(BoardContext)
  const [over, setOver] = useState(false)
  if (!board) throw new Error("DatabaseBoardLane needs a DatabaseBoard.")
  const { views, columns, rowId, face, onOpen, peekId, selected = [] } = layout
  const movable = Boolean(board.group.move)
  const properties = shownProperties(columns, views)

  function drop(event: DragEvent<HTMLElement>) {
    event.preventDefault()
    setOver(false)
    const held = board?.dragged.current
    if (!held || !event.dataTransfer.types.includes(DRAG_TYPE)) return
    board.dragged.current = null
    board.move(held.row, option.value)
  }

  return (
    <DatabaseLane
      over={over}
      aria-label={`${board.group.label}: ${option.label}`}
      onDragOver={(event) => {
        if (!movable || !event.dataTransfer.types.includes(DRAG_TYPE)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = "move"
        setOver(true)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) {
          setOver(false)
        }
      }}
      onDrop={drop}
    >
      <header className="flex h-8 items-center gap-2 px-1 text-sm">
        {option.value ? (
          <OptionChip option={option} />
        ) : (
          <span className="text-muted-foreground">{option.label}</span>
        )}
        <span className="text-muted-foreground tabular-nums">
          {count ?? rows.length}
        </span>
        {!movable && board.group.locked ? (
          <HugeiconsIcon
            icon={LockIcon}
            className="ms-auto size-3.5 text-muted-foreground/72"
            aria-label={board.group.locked}
          />
        ) : null}
      </header>
      {rows.length === 0 && empty ? (
        <p className="px-1 pb-1 text-xs text-muted-foreground">{empty}</p>
      ) : null}
      {rows.map((row) => {
        const id = rowId(row)
        return (
          <Card
            key={id}
            row={row}
            face={face(row)}
            properties={properties}
            onOpen={onOpen ? () => onOpen(row) : undefined}
            peeked={peekId === id}
            selected={selected.includes(id)}
            draggable={movable}
            onDragStart={
              movable
                ? (event) => {
                    board.dragged.current = { row, from: option.value }
                    event.dataTransfer.effectAllowed = "move"
                    event.dataTransfer.setData(DRAG_TYPE, id)
                  }
                : undefined
            }
            menu={
              movable ? (
                <MoveMenu
                  label={board.group.label}
                  options={board.options.filter(
                    (other) => other.value !== option.value
                  )}
                  onMove={(to) => board.move(row, to)}
                />
              ) : null
            }
          />
        )
      })}
      {footer}
      {onNew && !option.noNew ? (
        <DatabaseNewButton shape="card" onClick={onNew}>
          {newLabel}
        </DatabaseNewButton>
      ) : null}
    </DatabaseLane>
  )
}

function MoveMenu({
  label,
  options,
  onMove,
}: {
  label: string
  options: readonly DatabaseOption[]
  onMove: (value: string) => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <DatabaseCardMenuButton
            aria-label={`Move to another ${label.toLowerCase()}`}
          />
        }
      />
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Move to</DropdownMenuLabel>
          {options.map((option) => (
            <DropdownMenuItem
              key={option.value || "none"}
              onClick={() => onMove(option.value)}
            >
              <HugeiconsIcon
                icon={ArrowRight01Icon}
                aria-hidden="true"
                className="rtl:-scale-x-100"
              />
              <OptionChip option={option} />
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/* ------------------------------------------------------ gallery and list */

type SectionedProps<R> = LayoutProps<R> & {
  rows: readonly R[]
  /** The view's grouping, when it has one. */
  group?: DatabaseGroup<R> | null
  onNew?: (groupValue: string | null) => void
  newLabel?: string
  /** Shown when no row is left. */
  empty?: ReactNode
  /** Under everything, such as Load more. */
  after?: ReactNode
  label: string
}

/** The rows all together, or in the view's groups, each folding. */
function Sections<R>({
  views,
  rows,
  group,
  empty,
  after,
  children,
}: SectionedProps<R> & {
  /** `canNew` is false in a group a new record cannot start in. */
  children: (
    rows: readonly R[],
    groupValue: string | null,
    canNew: boolean
  ) => ReactNode
}) {
  const collapsed = views.active.collapsed
  return (
    <DatabaseBody>
      <div className="flex flex-col gap-4">
        {rows.length === 0 ? empty : null}
        {group
          ? groupRows(rows, group).map(({ option, rows: inGroup }) => {
              const key = collapseKey(option.value)
              const folded = collapsed.includes(key)
              return (
                <section key={key} className="flex flex-col gap-1">
                  <GroupHeading
                    option={option}
                    count={inGroup.length}
                    collapsed={folded}
                    onToggle={() => views.toggleCollapsed(key)}
                  />
                  {folded
                    ? null
                    : children(inGroup, option.value || null, !option.noNew)}
                </section>
              )
            })
          : rows.length
            ? children(rows, null, true)
            : null}
        {after}
      </div>
    </DatabaseBody>
  )
}

export function DatabaseGallery<R>(props: SectionedProps<R>) {
  const {
    views,
    columns,
    rowId,
    face,
    onOpen,
    peekId,
    selected = [],
    onNew,
    newLabel = "New",
    label,
  } = props
  const properties = shownProperties(columns, views)
  return (
    <Sections {...props}>
      {(rows, groupValue, canNew) => (
        <div className="flex flex-col gap-2">
          <DatabaseCardGrid aria-label={label}>
            {rows.map((row) => {
              const id = rowId(row)
              return (
                <Card
                  key={id}
                  row={row}
                  face={face(row)}
                  properties={properties}
                  onOpen={onOpen ? () => onOpen(row) : undefined}
                  peeked={peekId === id}
                  selected={selected.includes(id)}
                />
              )
            })}
          </DatabaseCardGrid>
          {onNew && canNew ? (
            <DatabaseNewButton
              shape="card"
              className="self-start"
              onClick={() => onNew(groupValue)}
            >
              {newLabel}
            </DatabaseNewButton>
          ) : null}
        </div>
      )}
    </Sections>
  )
}

/** Short, chat-like rows: the name, then the view's properties in a line. */
export function DatabaseList<R>(props: SectionedProps<R>) {
  const {
    views,
    columns,
    rowId,
    face,
    onOpen,
    peekId,
    onNew,
    newLabel = "New",
    label,
  } = props
  const properties = shownProperties(columns, views)
  return (
    <Sections {...props}>
      {(rows, groupValue, canNew) => (
        <div>
          <ul aria-label={label}>
            {rows.map((row) => {
              const id = rowId(row)
              const shown = face(row)
              const line = properties
                .map((column) => ({ column, preview: previewOf(column, row) }))
                .filter((item) => item.preview !== null && item.preview !== "")
              return (
                <li key={id}>
                  <DatabaseListRow
                    peeked={peekId === id}
                    readOnly={!onOpen}
                    aria-current={peekId === id || undefined}
                    onClick={onOpen ? () => onOpen(row) : undefined}
                  >
                    {shown.leading}
                    <span className="flex min-w-0 flex-1 flex-col">
                      <bdi dir="auto" className="truncate text-sm font-medium">
                        {shown.title || "Untitled"}
                      </bdi>
                      {line.length ? (
                        <span className="flex min-w-0 items-center gap-1.5 overflow-hidden text-xs whitespace-nowrap text-muted-foreground">
                          {line.map(({ column, preview }, index) => (
                            <span
                              key={column.id}
                              className="flex min-w-0 shrink items-center gap-1.5"
                            >
                              {index > 0 ? (
                                <span aria-hidden="true">·</span>
                              ) : null}
                              <span className="sr-only">{column.label}: </span>
                              <span className="truncate">{preview}</span>
                            </span>
                          ))}
                        </span>
                      ) : null}
                    </span>
                  </DatabaseListRow>
                </li>
              )
            })}
          </ul>
          {onNew && canNew ? (
            <DatabaseNewButton shape="line" onClick={() => onNew(groupValue)}>
              {newLabel}
            </DatabaseNewButton>
          ) : null}
        </div>
      )}
    </Sections>
  )
}

import {
  createContext,
  Fragment,
  useContext,
  useId,
  useState,
  type ReactNode,
} from "react"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  Calendar03Icon,
  FullScreenIcon,
  LayoutRightIcon,
  MoreHorizontalIcon,
} from "@hugeicons/core-free-icons"

import {
  RecordActionPicker,
  type RecordActionDefinition,
  type RecordPickerWords,
} from "@/components/record-action-picker"
import { useRecordActions } from "@/components/use-record-actions"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { DatabaseBarButton } from "@/components/ui/database"
import { RecordPanel } from "@/components/ui/record-panel"
import { IconTile } from "@/components/icon-tile"
import { RECORD_ROW_LABEL } from "@/components/record-profile"
import { ALL_ACTIVITY } from "@/features/calendar/calendar-search"
import { useFitRows } from "@/hooks/use-fit-rows"
import { useIsMobile } from "@/hooks/use-mobile"
import { useT } from "@/lib/i18n/i18n"
import type {
  SheetLayout,
  SheetLayoutChoice,
} from "@/components/record-sheet-model"

/**
 * The record sheet's shared header and add-flow parts, from the customer
 * sheet: one-tap action chips with a + picker, the Drawer / Full page
 * layout switch, the More menu trigger and the compact choice tiles that
 * start an add form.
 */

export type { RecordActionDefinition, RecordPickerWords }

/** A record header shows at most this many chips until + Action adds more. */
const DEFAULT_CHIP_LIMIT = 4

/** The row's first chip, the record's main next step, keeps its word. */
const LeadChipContext = createContext(false)

/** Icon and short label inside an action chip; a narrow sheet keeps the icon. */
export function ActionChipLabel({
  icon,
  label,
}: {
  icon: IconSvgElement
  label: string
}) {
  const lead = useContext(LeadChipContext)
  return (
    <>
      <HugeiconsIcon icon={icon} aria-hidden="true" />
      {/* When the labels would not fit on a phone's one row, the chips keep
          their icons only, so the row never wraps or clips; the word stays
          as the chip's name for screen readers. The first chip keeps its
          word, so the row always says what its main step does. */}
      <span className={lead ? undefined : "in-data-[labels=icons]:sr-only"}>
        {label}
      </span>
    </>
  )
}

/**
 * The record header's second row (`FormSheet headerRow`): one-tap actions
 * as `view-chip` buttons or links, then + Action to choose which show (kept
 * in this browser under `storageKey`; the first four of `defaults` until
 * then). `chip` returns null for an action the record cannot take, which
 * leaves it out. Desktop always shows each chip's word, wrapping onto more
 * lines instead; phones keep one row, icons alone when tight, except the
 * first chip.
 */
export function RecordActionChips<A extends string>({
  label,
  actions,
  defaults,
  storageKey,
  words,
  chip,
  rows = false,
  keepLabels = false,
}: {
  /** Accessible name of the row, for example "Customer actions". */
  label: string
  actions: readonly RecordActionDefinition<A>[]
  defaults: readonly A[]
  storageKey: string
  words: RecordPickerWords
  chip: (action: A) => ReactNode
  /**
   * Let the chips wrap on a phone too, for a full record page's left
   * column: one line when they fit (+ Action giving up its word first),
   * else two, never three. A phone's sheet header keeps one row and drops
   * labels instead. Desktop always wraps.
   */
  rows?: boolean
  /**
   * With `rows`, never drop the labels: when two lines are not enough the
   * chips take a third. Desktop always keeps them.
   */
  keepLabels?: boolean
}) {
  const isMobile = useIsMobile()
  const wrap = rows || !isMobile
  const picked = useRecordActions(storageKey, actions, defaults)
  const available = picked.shown
    .map((action) => ({ action, node: chip(action) }))
    .filter(({ node }) => node !== null && node !== undefined && node !== false)
  // Until the viewer picks their own, the first few chips this record can
  // take; a chosen set shows in full.
  const visible = picked.chosen
    ? available
    : available.slice(0, DEFAULT_CHIP_LIMIT)
  const held = available.slice(visible.length).map(({ action }) => action)
  const added = picked.shown.filter((action) => !held.includes(action))
  const [rowsElement, setRowsElement] = useState<HTMLElement | null>(null)
  useFitRows(rowsElement, {
    keepLabels: keepLabels || !isMobile,
  })
  const picker = (
    <RecordActionPicker
      actions={actions}
      added={added}
      words={words}
      onPick={(action, isAdded) => {
        if (!isAdded) picked.replace([...added, action])
      }}
      onRemove={(action) =>
        picked.replace(added.filter((value) => value !== action))
      }
    />
  )
  const chips = visible.map(({ action, node }, index) =>
    index === 0 ? (
      <LeadChipContext.Provider key={action} value>
        {node}
      </LeadChipContext.Provider>
    ) : (
      <Fragment key={action}>{node}</Fragment>
    )
  )
  if (wrap) {
    return (
      // Each line is the sheet's 44px action row: 44px chips 8px apart on
      // phones, 32px chips on the same 44px step wider.
      <nav
        ref={setRowsElement}
        aria-label={label}
        className="flex w-full min-w-0 flex-wrap items-center gap-x-0.5 gap-y-2 md:gap-y-3 md:py-1.5"
      >
        {chips}
        {picker}
      </nav>
    )
  }
  return (
    <>
      <nav aria-label={label} className="flex min-w-0 items-center gap-0.5">
        {chips}
      </nav>
      {picker}
    </>
  )
}

/** The Drawer and Full page choices, in a menu of their own or in More. */
export function SheetLayoutMenuItems({
  layout,
  onLayoutChange,
}: {
  layout: SheetLayout
  onLayoutChange: (layout: SheetLayout) => void
}) {
  const t = useT()
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel>{t("record.layout")}</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        value={layout}
        onValueChange={(value) => onLayoutChange(value as SheetLayout)}
      >
        <DropdownMenuRadioItem value="drawer">
          <HugeiconsIcon icon={LayoutRightIcon} aria-hidden="true" />
          {t("record.layout.drawer")}
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="page">
          <HugeiconsIcon icon={FullScreenIcon} aria-hidden="true" />
          {t("record.layout.page")}
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </DropdownMenuGroup>
  )
}

/** The header's Layout menu: Drawer or Full page. */
export function SheetLayoutMenu({
  layout,
  onLayoutChange,
}: {
  layout: SheetLayout
  onLayoutChange: (layout: SheetLayout) => void
}) {
  const t = useT()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("record.layout")}
          />
        }
      >
        <HugeiconsIcon
          icon={layout === "page" ? FullScreenIcon : LayoutRightIcon}
          aria-hidden="true"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" width="content">
        <SheetLayoutMenuItems layout={layout} onLayoutChange={onLayoutChange} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The header's More menu: a ghost three-dot button and its items. */
export function SheetMoreMenu({
  label,
  children,
}: {
  /** Accessible name, for example "More customer actions". */
  label: string
  /** `DropdownMenuGroup`s of items; destructive ones last. */
  children: ReactNode
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={label}
          />
        }
      >
        <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" width="content">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * The ⋯ menu at the end of a side peek's band (`DatabasePeek`): how the
 * record opens (Drawer or Full page) when the viewer may choose, then the
 * record's own items.
 */
export function PeekMoreMenu({
  label,
  sheetLayout,
  children,
}: {
  /** Accessible name, for example "More product actions". */
  label: string
  sheetLayout: SheetLayoutChoice
  /** `DropdownMenuGroup`s of items; destructive ones last. */
  children?: ReactNode
}) {
  if (!sheetLayout.showMenu && !children) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<DatabaseBarButton aria-label={label} />}>
        <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        {sheetLayout.showMenu ? (
          <>
            <SheetLayoutMenuItems
              layout={sheetLayout.layout}
              onLayoutChange={sheetLayout.setLayout}
            />
            {children ? <DropdownMenuSeparator /> : null}
          </>
        ) : null}
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * A More menu item that opens the calendar on the day a record happened, with
 * that day's list showing. `day` is the record's shop day (`YYYY-MM-DD`).
 */
export function ShowOnCalendarItem({
  day,
}: {
  day: string | null | undefined
}) {
  const t = useT()
  if (!day) return null
  return (
    <DropdownMenuItem
      render={
        <Link
          to="/calendar"
          search={{ date: day, day, activity: ALL_ACTIVITY }}
        />
      }
    >
      <HugeiconsIcon icon={Calendar03Icon} aria-hidden="true" />
      {t("shell.showOnCalendar")}
    </DropdownMenuItem>
  )
}

/** One choice that starts an add form: an icon and a word. */
export type ChoiceTile<V extends string> = {
  value: V
  icon: IconSvgElement
  label: string
}

/**
 * The first step of an add form that needs one kind decision (Person or
 * Company; Device, Accessory or Service): a short label and one row of
 * compact tiles, an icon over a word, at every width. Choosing one shows
 * the rows for that kind, where the choice can still be changed.
 */
export function ChoiceTiles<V extends string>({
  label,
  choices,
  onChoose,
}: {
  label: string
  choices: readonly ChoiceTile<V>[]
  onChoose: (value: V) => void
}) {
  const labelId = useId()
  return (
    <div
      role="group"
      aria-labelledby={labelId}
      className="flex min-w-0 flex-col gap-1.5"
    >
      <span id={labelId} className={RECORD_ROW_LABEL}>
        {label}
      </span>
      <div
        className={
          choices.length > 2
            ? "grid grid-cols-3 gap-2"
            : "grid grid-cols-2 gap-2"
        }
      >
        {choices.map((choice) => (
          <RecordPanel
            key={choice.value}
            render={<button type="button" />}
            interactive="selectable"
            padding="sm"
            spacing="tight"
            className="flex flex-col items-center text-center"
            onClick={() => onChoose(choice.value)}
          >
            <IconTile size="sm">
              <HugeiconsIcon icon={choice.icon} aria-hidden="true" />
            </IconTile>
            <span className="max-w-full truncate font-medium">
              {choice.label}
            </span>
          </RecordPanel>
        ))}
      </div>
    </div>
  )
}

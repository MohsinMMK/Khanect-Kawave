import { useState, type ReactNode } from "react"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import { MoreHorizontalIcon } from "@hugeicons/core-free-icons"

import {
  DatabasePageTitle,
  DatabasePeek,
  DatabaseProperties,
} from "@/components/database/database-page"
import type { DatabaseColumn } from "@/components/database/database-model"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import type { DatabaseViews } from "@/components/database/use-database-views"
import { ActionChipLabel } from "@/components/record-sheet-parts"
import { Button } from "@/components/ui/button"
import { DatabaseBarButton } from "@/components/ui/database"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

/*
 * A Console record in the shared database's side peek (DESIGN.md "Database
 * views"): its large name, the register's columns as properties (shown, never
 * edited: the Console changes things only through its explicit actions,
 * which ask why), then the one-tap actions and the record's own sections.
 */

/** The ⋯ menu in the peek's band, for a record's Console actions. */
export function ConsolePeekMenu({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<DatabaseBarButton aria-label={label} />}>
        <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A record's one-tap actions, as the peek's chips. */
export function ConsoleChips({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {children}
    </div>
  )
}

/**
 * A chip that starts one of the record's explicit actions. The action asks
 * why before anything happens.
 */
export function ConsoleChipButton({
  icon,
  label,
  accessibleLabel,
  disabled,
  onClick,
}: {
  icon: IconSvgElement
  label: string
  accessibleLabel?: string
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <Button
      type="button"
      variant="view-chip"
      size="view-chip"
      aria-label={accessibleLabel}
      disabled={disabled}
      onClick={onClick}
    >
      <ActionChipLabel icon={icon} label={label} />
    </Button>
  )
}

/**
 * The record's page, like a Notion database page: the picture and name, the
 * chips, the properties, then the sections. The side peek shows it whole;
 * a full page shows it in its left column and the sections on the right.
 */
export function ConsolePeekPage<R>({
  row,
  title,
  titleLabel,
  leading,
  chips,
  columns,
  views,
  propertiesLabel,
  idPrefix,
  sections,
}: {
  row: R
  title: string
  titleLabel: string
  leading?: ReactNode
  chips?: ReactNode
  columns: readonly DatabaseColumn<R>[]
  views: DatabaseViews
  propertiesLabel: string
  idPrefix: string
  sections?: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-4">
        <DatabasePageTitle leading={leading} value={title} label={titleLabel} />
        {chips ? <div className="ps-6">{chips}</div> : null}
        <DatabaseProperties
          row={row}
          columns={columns}
          views={views}
          label={propertiesLabel}
          idPrefix={idPrefix}
        />
      </div>
      {sections}
    </div>
  )
}

/**
 * The side peek of a Console list. `row` is the open record (undefined when
 * closed); the peek keeps the last record on screen while it slides away.
 */
export function ConsolePeek<R>({
  row,
  rowId,
  ids,
  noun,
  label,
  title,
  titleLabel,
  leading,
  chips,
  menu,
  menuLabel,
  columns,
  views,
  propertiesLabel,
  sections,
  onSwitch,
  onClose,
}: {
  row: R | undefined
  rowId: (row: R) => string
  /** The rows the view shows, for previous and next. */
  ids: readonly string[]
  /** One record's word: "member", "plan". */
  noun: string
  /** The panel's name for screen readers. */
  label: (row: R) => string
  title: (row: R) => string
  /** The name field's label, such as "Plan name". */
  titleLabel: string
  leading?: ReactNode
  chips?: (row: R) => ReactNode
  menu?: (row: R) => ReactNode
  menuLabel?: (row: R) => string
  columns: readonly DatabaseColumn<R>[]
  views: DatabaseViews
  propertiesLabel: string
  sections?: (row: R) => ReactNode
  onSwitch: (id: string) => void
  onClose: () => void
}) {
  const exit = useDatabasePeekExit(row !== undefined)
  const [held, setHeld] = useState(row)
  if (row !== undefined && row !== held) setHeld(row)
  const shown = row ?? held
  if (!exit.shown || shown === undefined) return null
  const id = rowId(shown)
  const menuItems = menu?.(shown)
  return (
    <DatabasePeek
      label={label(shown)}
      noun={noun}
      ids={ids}
      currentId={id}
      onSwitch={onSwitch}
      onClose={onClose}
      closing={exit.closing}
      actions={
        menuItems ? (
          <ConsolePeekMenu label={menuLabel?.(shown) ?? title(shown)}>
            {menuItems}
          </ConsolePeekMenu>
        ) : null
      }
    >
      <ConsolePeekPage
        key={id}
        row={shown}
        title={title(shown)}
        titleLabel={titleLabel}
        leading={leading}
        chips={chips?.(shown)}
        columns={columns}
        views={views}
        propertiesLabel={propertiesLabel}
        idPrefix={`console-${noun}-${id}`}
        sections={sections?.(shown)}
      />
    </DatabasePeek>
  )
}

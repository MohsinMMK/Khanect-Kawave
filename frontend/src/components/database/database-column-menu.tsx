import { useRef, useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowDataTransferHorizontalIcon,
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  FilterHorizontalIcon,
  LayoutGridIcon,
  LockIcon,
  PencilEdit02Icon,
  PinIcon,
  PinOffIcon,
  SortByDown01Icon,
  SortByUp01Icon,
  TextWrapIcon,
  ViewOffIcon,
} from "@hugeicons/core-free-icons"

import { DatabaseCalcButton } from "@/components/ui/database"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuSwitchItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip"

import { ruleColumns } from "./database-engine"
import { FilterChoices } from "./database-filter-choices"
import {
  CALC_LABEL,
  calcLabel,
  calcShort,
  calcsFor,
  calculate,
  columnLabel,
  fixedShape,
  formatCalc,
  viewRules,
  viewSorts,
  type DatabaseCalc,
  type DatabaseColumn,
  type DatabaseEditStart,
  type DatabaseFilter,
  type DatabaseGroup,
  type DatabaseRetype,
  retypeGroups,
} from "./database-model"
import { RuleEditor } from "./database-rule-editor"
import { newRule, saveRule, sortFirst } from "./database-rule-model"
import { renameColumn, type DatabaseViews } from "./use-database-views"

/*
 * A column's header menu, like Notion's: its name in place, then Edit
 * property and Change type for a shop's own property, then filter, sort,
 * group, freeze, hide and wrap, then moving it. Edit property opens its
 * panel where this menu was (`onEdit`), never a dialog. The footer under
 * each column holds "Calculate".
 *
 * A fixed-shape view (`shape: "fixed"`) keeps freeze and wrap only: no
 * renaming, filter, sort, group, hiding or moving.
 */

export function ColumnMenu<R>({
  views,
  column,
  shown,
  filter,
  group,
  rows,
  onClose,
  onEdit,
}: {
  views: DatabaseViews
  column: DatabaseColumn<R>
  /** The shown columns' ids, the title first. */
  shown: readonly string[]
  filter?: DatabaseFilter
  group?: DatabaseGroup<R>
  /** The loaded rows, for a rule's value list on a column without options. */
  rows?: readonly R[]
  onClose: () => void
  /** Opens the column's Edit property panel in this menu's place. */
  onEdit?: (start?: DatabaseEditStart) => void
}) {
  const view = views.active
  const fixed = fixedShape(view)
  const frozenHere = view.frozen === column.id
  const index = shown.indexOf(column.id)
  const firstSort = viewSorts(view)[0]
  const sortValue = firstSort?.column === column.id ? firstSort.dir : ""
  // The header's Filter edits the first rule on this column, or starts one
  // (kept from the first change on; an untouched draft filters nothing).
  const typed = !fixed && !filter && ruleColumns([column]).length > 0
  const [draft] = useState(() => newRule(column))
  const rule =
    viewRules(view).find((other) => other.column === column.id) ?? draft

  return (
    <DropdownMenuContent align="start" width="auto" className="w-60">
      {column.locked || fixed ? (
        // A locked column keeps its own name: reports and downloads read it.
        <DropdownMenuGroup>
          <DropdownMenuLabel>
            <span className="flex items-center gap-1.5">
              <HugeiconsIcon icon={column.icon} aria-hidden="true" />
              <span className="truncate">{columnLabel(column, view)}</span>
            </span>
          </DropdownMenuLabel>
        </DropdownMenuGroup>
      ) : (
        <RenameField views={views} column={column} onDone={onClose} />
      )}
      <DatabaseTypeItems column={column} onEdit={onEdit} />
      <DropdownMenuSeparator />

      <DropdownMenuGroup>
        {filter && !fixed ? (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <HugeiconsIcon icon={FilterHorizontalIcon} aria-hidden="true" />
              Filter
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-56">
              <FilterChoices views={views} filter={filter} />
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ) : null}
        {typed ? (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <HugeiconsIcon icon={FilterHorizontalIcon} aria-hidden="true" />
              Filter
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-60">
              <RuleEditor
                column={column}
                label={columnLabel(column, view)}
                rule={rule}
                rows={rows}
                orChoice={false}
                onChange={(next) => saveRule(views, next)}
              />
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ) : null}
        {column.sortable && !fixed ? (
          <DropdownMenuRadioGroup
            value={sortValue}
            // Sorts by this column first; other keys stay as tie-breakers.
            onValueChange={(dir: "asc" | "desc") =>
              sortFirst(views, column.id, dir)
            }
          >
            <DropdownMenuRadioItem value="asc">
              <HugeiconsIcon icon={SortByUp01Icon} aria-hidden="true" />
              Sort ascending
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="desc">
              <HugeiconsIcon icon={SortByDown01Icon} aria-hidden="true" />
              Sort descending
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        ) : null}
        {group && !fixed ? (
          <DropdownMenuCheckboxItem
            checked={view.group === group.id}
            onCheckedChange={(checked) =>
              views.update({
                group: checked ? group.id : null,
                collapsed: [],
              })
            }
          >
            <HugeiconsIcon icon={LayoutGridIcon} aria-hidden="true" />
            Group by {group.label.toLowerCase()}
          </DropdownMenuCheckboxItem>
        ) : null}
        <DropdownMenuItem
          // Freezing is for a wide screen: a phone has no room for it.
          className="max-md:hidden"
          onClick={() => views.setFrozen(frozenHere ? null : column.id)}
        >
          <HugeiconsIcon
            icon={frozenHere ? PinOffIcon : PinIcon}
            aria-hidden="true"
          />
          {frozenHere ? "Unfreeze columns" : "Freeze up to column"}
        </DropdownMenuItem>
        {column.title || column.locked || fixed ? null : (
          <DropdownMenuItem onClick={() => views.toggleHidden(column.id)}>
            <HugeiconsIcon icon={ViewOffIcon} aria-hidden="true" />
            Hide
          </DropdownMenuItem>
        )}
        <DropdownMenuSwitchItem
          checked={view.wrap.includes(column.id)}
          onCheckedChange={() => views.toggleWrap(column.id)}
        >
          <HugeiconsIcon icon={TextWrapIcon} aria-hidden="true" />
          Wrap text
        </DropdownMenuSwitchItem>
      </DropdownMenuGroup>

      {column.title || fixed ? null : (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem
              closeOnClick={false}
              disabled={index <= 1}
              onClick={() => views.moveColumn(column.id, -1, shown)}
            >
              <HugeiconsIcon
                icon={ArrowLeft01Icon}
                aria-hidden="true"
                className="rtl:-scale-x-100"
              />
              Move left
            </DropdownMenuItem>
            <DropdownMenuItem
              closeOnClick={false}
              disabled={index >= shown.length - 1}
              onClick={() => views.moveColumn(column.id, 1, shown)}
            >
              <HugeiconsIcon
                icon={ArrowRight01Icon}
                aria-hidden="true"
                className="rtl:-scale-x-100"
              />
              Move right
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </>
      )}
    </DropdownMenuContent>
  )
}

/**
 * A name editable at the top of a menu, like Notion's. Keys stay in the
 * field (the menu would take letters as type-to-find), except Escape,
 * which puts the old name back and closes the menu, and the arrows and
 * Tab, which reach the items. Leaving the field or Enter saves.
 */
export function MenuNameField({
  icon,
  defaultValue,
  label,
  onSave,
  onDone,
  maxLength,
  placeholder,
}: {
  icon: DatabaseColumn<unknown>["icon"]
  defaultValue: string
  label: string
  onSave: (name: string) => void
  onDone: () => void
  /** The longest name the field takes, such as a view's 60 characters. */
  maxLength?: number
  /** Shown while a new name is still empty. */
  placeholder?: string
}) {
  // Set once Enter saved or Escape gave up, so the blur as the menu closes
  // neither saves again nor keeps an abandoned name.
  const settled = useRef(false)
  return (
    <div className="flex items-center gap-1.5 p-1">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md border text-muted-foreground md:size-7">
        <HugeiconsIcon icon={icon} className="size-4" aria-hidden="true" />
      </span>
      <Input
        size="sm"
        defaultValue={defaultValue}
        aria-label={label}
        maxLength={maxLength}
        placeholder={placeholder}
        autoComplete="off"
        onChange={() => {
          settled.current = false
        }}
        onBlur={(event) => {
          // Only a typed change saves: closing the menu, or leaving for one
          // of its items, keeps the name as it was.
          if (settled.current || event.target.value === defaultValue) return
          onSave(event.target.value)
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            // Puts the old name back without saving; the menu then closes.
            settled.current = true
            event.currentTarget.value = defaultValue
            return
          }
          if (["ArrowDown", "ArrowUp", "Tab"].includes(event.key)) return
          event.stopPropagation()
          if (event.key === "Enter") {
            event.preventDefault()
            settled.current = true
            if (event.currentTarget.value !== defaultValue)
              onSave(event.currentTarget.value)
            onDone()
          }
        }}
      />
    </div>
  )
}

function RenameField<R>({
  views,
  column,
  onDone,
}: {
  views: DatabaseViews
  column: DatabaseColumn<R>
  onDone: () => void
}) {
  return (
    <MenuNameField
      icon={column.icon}
      // A shop's own property is renamed itself, so its own name shows.
      defaultValue={
        column.rename ? column.label : columnLabel(column, views.active)
      }
      label="Property name"
      onSave={(name) => renameColumn(views, column, name)}
      onDone={onDone}
    />
  )
}

/**
 * One footer cell: blank until hovered ("Calculate"), or the chosen figure
 * for the rows the view shows. `partial` marks a table that does not hold
 * every row: its Sum and Average say "of loaded rows".
 */
export function CalculateCell<R>({
  views,
  column,
  rows,
  partial = false,
}: {
  views: DatabaseViews
  column: DatabaseColumn<R>
  rows: readonly R[]
  partial?: boolean
}) {
  const saved: DatabaseCalc = views.active.calcs[column.id] ?? "none"
  // A calculation the column no longer offers (Sum on payments) is unset.
  const chosen: DatabaseCalc = calcsFor(column).includes(saved) ? saved : "none"
  const figure =
    chosen === "none"
      ? ""
      : formatCalc(column, chosen, calculate(rows, column, chosen))
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <DatabaseCalcButton
            set={Boolean(figure)}
            aria-label={
              figure
                ? `${calcLabel(chosen, partial)}: ${figure}. Change calculation`
                : "Calculate"
            }
          />
        }
      >
        {figure ? (
          <>
            <span className="text-muted-foreground/72 uppercase">
              {calcShort(chosen, partial)}
            </span>
            <span className="truncate font-medium text-foreground tabular-nums">
              {figure}
            </span>
          </>
        ) : (
          <>
            Calculate
            <HugeiconsIcon
              icon={ArrowDown01Icon}
              className="size-3"
              aria-hidden="true"
            />
          </>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" width="auto" className="w-52">
        <DropdownMenuRadioGroup
          value={chosen}
          onValueChange={(value: DatabaseCalc) =>
            views.setCalc(column.id, value)
          }
        >
          {calcsFor(column).map((choice) => (
            <DropdownMenuRadioItem key={choice} value={choice}>
              {CALC_LABEL[choice]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * Change type, like Notion's: the column's type list, its own type ticked.
 * Shared by the header menu and the property's row on a record. A change
 * that needs more (what a link points to, values it would clear, choices
 * to add) goes on in Edit property's panel (`onEdit`).
 */
/**
 * Edit property and Change type, shared by a column's header menu and its
 * row on a record. A built-in whose type can't change shows Change type
 * disabled, with a lock that gives the reason on hover (`typeLock`).
 */
export function DatabaseTypeItems<R>({
  column,
  onEdit,
}: {
  column: DatabaseColumn<R>
  onEdit?: (start?: DatabaseEditStart) => void
}) {
  const edit = column.edit && onEdit ? column.edit : undefined
  if (!edit && !column.retype && !column.typeLock) return null
  return (
    <DropdownMenuGroup>
      {edit ? (
        <DropdownMenuItem onClick={() => onEdit?.()}>
          <HugeiconsIcon icon={PencilEdit02Icon} aria-hidden="true" />
          {edit.label}
        </DropdownMenuItem>
      ) : null}
      {column.retype ? (
        <DatabaseRetypeMenu retype={column.retype} onEdit={onEdit} />
      ) : column.typeLock ? (
        <LockedTypeItem reason={column.typeLock} />
      ) : null}
    </DropdownMenuGroup>
  )
}

/** Change type, off: the lock's reason shows on hover and is read aloud. */
function LockedTypeItem({ reason }: { reason: string }) {
  return (
    <Tooltip>
      {/* A disabled item takes no pointer, so its wrapper carries the hover. */}
      <TooltipTrigger render={<div />}>
        <DropdownMenuItem disabled>
          <HugeiconsIcon
            icon={ArrowDataTransferHorizontalIcon}
            aria-hidden="true"
          />
          {/* Touch screens have no hover, so they show the reason under
              the name (DESIGN.md: a tooltip never carries information alone). */}
          <span className="flex min-w-0 flex-col">
            Change type
            <span className="hidden max-w-56 text-xs text-muted-foreground pointer-coarse:block">
              {reason}
            </span>
          </span>
          <span className="sr-only pointer-coarse:hidden">. {reason}</span>
          <HugeiconsIcon
            icon={LockIcon}
            aria-hidden="true"
            className="ms-auto size-3.5"
          />
        </DropdownMenuItem>
      </TooltipTrigger>
      <TooltipPopup side="right">{reason}</TooltipPopup>
    </Tooltip>
  )
}

export function DatabaseRetypeMenu({
  retype,
  onEdit,
}: {
  retype: DatabaseRetype
  onEdit?: (start?: DatabaseEditStart) => void
}) {
  const current = retype.options.find(
    (option) => option.value === retype.current
  )
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <HugeiconsIcon
          icon={current?.icon ?? ArrowDataTransferHorizontalIcon}
          aria-hidden="true"
        />
        Change type
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <DropdownMenuRadioGroup
          value={retype.current}
          onValueChange={(value: string) => {
            if (value === retype.current) return
            void Promise.resolve(retype.onSelect(value)).then((start) => {
              if (start && onEdit) onEdit(start)
            })
          }}
        >
          {retypeGroups(retype.options).map(({ group, options }, index) => (
            <DropdownMenuGroup key={group ?? index}>
              {index ? <DropdownMenuSeparator /> : null}
              {group ? <DropdownMenuLabel>{group}</DropdownMenuLabel> : null}
              {options.map((option) => (
                // Closes the menu: a change may open Edit property next.
                <DropdownMenuRadioItem
                  key={option.value}
                  value={option.value}
                  closeOnClick
                >
                  <HugeiconsIcon icon={option.icon} aria-hidden="true" />
                  {option.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuGroup>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

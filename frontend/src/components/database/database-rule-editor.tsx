import type { KeyboardEvent } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowDown01Icon,
  ArrowDownDoubleIcon,
  ArrowUpDoubleIcon,
  Cancel01Icon,
  PlusSignIcon,
  SortByDown01Icon,
  SortByUp01Icon,
} from "@hugeicons/core-free-icons"

import { DatabasePill, DatabasePillPart } from "@/components/ui/database"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSegment,
  DropdownMenuSegmented,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"

import { OptionChip } from "./database-cells"
import { columnOperators, ruleChoices, ruleSummary } from "./database-engine"
import {
  columnLabel,
  columnType,
  viewSorts,
  type DatabaseColumn,
  type DatabaseRule,
  type DatabaseRuleValue,
  type SortDirection,
} from "./database-model"
import { typeOperator } from "./database-types"
import { removeRule, saveRule, saveSorts } from "./database-rule-model"
import type { DatabaseViews } from "./use-database-views"
import { BarTip } from "./database-pills"
import { ruleWords, sortWords } from "./database-bar-model"

/*
 * The typed filter rules and the sort keys of a view, like Notion's: a
 * rule picks a property, an operator its type offers and a value in an
 * input that suits it; sort keys are a short ordered list. Menus open and
 * close at once (no motion), as every database menu.
 */

/**
 * Keys typed into a field inside a menu stay in the field (the menu would
 * take letters as type-to-find), except Escape, Tab and the arrows up and
 * down, which reach the menu.
 */
function keepKeys(event: KeyboardEvent<HTMLInputElement>) {
  if (["Escape", "Tab", "ArrowDown", "ArrowUp"].includes(event.key)) return
  event.stopPropagation()
}

/**
 * One rule's editor as menu rows: the operator, then the value its input
 * needs, then whether it joins the Or group. `onChange` gets the whole
 * rule back each time.
 */
export function RuleEditor<R>({
  column,
  label,
  rule,
  rows,
  onChange,
  orChoice = true,
}: {
  column: DatabaseColumn<R>
  /** The column's name in this view. */
  label: string
  rule: DatabaseRule
  /** The loaded rows, for a value list when the column has no options. */
  rows?: readonly R[]
  onChange: (rule: DatabaseRule) => void
  /** Offers And / Or (the toolbar's chips; not the header menu). */
  orChoice?: boolean
}) {
  const type = columnType(column)
  const operators = columnOperators(column)
  const operator = typeOperator(type, rule.op) ?? operators[0]
  if (!operator) return null

  const setValue = (value: DatabaseRuleValue) => onChange({ ...rule, value })
  const setOperator = (op: string) => {
    const next = typeOperator(type, op)
    if (!next) return
    // A value of another kind would not read: it starts again.
    const keep = next.input === operator.input && next.input !== "none"
    const changed: DatabaseRule = { ...rule, op }
    if (!keep) delete changed.value
    onChange(changed)
  }

  return (
    <>
      <DropdownMenuGroup>
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={operator.id} onValueChange={setOperator}>
          {operators.map((item) => (
            <DropdownMenuRadioItem
              key={item.id}
              value={item.id}
              closeOnClick={false}
            >
              {item.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuGroup>
      <RuleValueInput
        column={column}
        label={label}
        input={operator.input}
        value={rule.value}
        rows={rows}
        onChange={setValue}
      />
      {orChoice ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>Rows must match</DropdownMenuLabel>
            <DropdownMenuSegmented
              value={rule.or ? "or" : "and"}
              onValueChange={(join: string) => {
                const changed: DatabaseRule = { ...rule }
                if (join === "or") changed.or = true
                else delete changed.or
                onChange(changed)
              }}
            >
              <DropdownMenuSegment value="and">Every rule</DropdownMenuSegment>
              <DropdownMenuSegment value="or">Any Or rule</DropdownMenuSegment>
            </DropdownMenuSegmented>
          </DropdownMenuGroup>
        </>
      ) : null}
    </>
  )
}

/** The value of a rule in the input its operator needs. */
function RuleValueInput<R>({
  column,
  label,
  input,
  value,
  rows,
  onChange,
}: {
  column: DatabaseColumn<R>
  label: string
  input: ReturnType<typeof columnOperators>[number]["input"]
  value: DatabaseRuleValue | undefined
  rows?: readonly R[]
  onChange: (value: DatabaseRuleValue) => void
}) {
  if (input === "none") return null

  if (input === "options") {
    const chosen = Array.isArray(value) ? value : []
    const choices = ruleChoices(column, rows)
    return (
      <>
        <DropdownMenuSeparator />
        <DropdownMenuGroup className="max-h-60 overflow-y-auto">
          {choices.length ? null : (
            <DropdownMenuItem disabled>Nothing to choose yet</DropdownMenuItem>
          )}
          {choices.map((option) => (
            <DropdownMenuCheckboxItem
              key={option.value}
              checked={chosen.includes(option.value)}
              closeOnClick={false}
              onCheckedChange={() =>
                onChange(
                  chosen.includes(option.value)
                    ? chosen.filter((item) => item !== option.value)
                    : [...chosen, option.value]
                )
              }
            >
              <OptionChip option={option} />
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuGroup>
      </>
    )
  }

  const text =
    value === null || value === undefined || Array.isArray(value)
      ? ""
      : String(value)
  return (
    <>
      <DropdownMenuSeparator />
      <div className="flex items-center gap-1.5 p-1">
        <Input
          size="sm"
          aria-label={`${label} value`}
          autoComplete="off"
          type={input === "date" ? "date" : "text"}
          inputMode={
            input === "number" || input === "money" || input === "days"
              ? "decimal"
              : undefined
          }
          placeholder={
            input === "days" ? "Days" : input === "date" ? undefined : "Value"
          }
          value={text}
          onKeyDown={keepKeys}
          onChange={(event) => {
            const typed = event.target.value
            // A day count is a whole number; other values keep their text,
            // so an amount stays exact ("12.50", never 12.5).
            if (input === "days") {
              const days = Number.parseInt(typed, 10)
              onChange(Number.isFinite(days) && days >= 0 ? days : null)
            } else onChange(typed)
          }}
        />
        {input === "days" ? (
          <span className="shrink-0 text-xs text-muted-foreground">days</span>
        ) : null}
      </div>
    </>
  )
}

/** One rule's options as menu rows: its editor, then Clear rule. */
function RuleMenu<R>({
  views,
  rule,
  column,
  label,
  rows,
}: {
  views: DatabaseViews
  rule: DatabaseRule
  column: DatabaseColumn<R> | undefined
  label: string
  rows?: readonly R[]
}) {
  return (
    <>
      {column ? (
        <RuleEditor
          column={column}
          label={label}
          rule={rule}
          rows={rows}
          onChange={(next) => saveRule(views, next)}
        />
      ) : (
        <DropdownMenuGroup>
          <DropdownMenuLabel>This property was removed.</DropdownMenuLabel>
        </DropdownMenuGroup>
      )}
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={() => removeRule(views, rule.id)}>
        <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
        Clear rule
      </DropdownMenuItem>
    </>
  )
}

/** One rule inside the Filter button: its words open its editor. */
export function RulePill<R>({
  views,
  rule,
  columns,
  rows,
  open,
  onOpenChange,
}: {
  views: DatabaseViews
  rule: DatabaseRule
  columns: readonly DatabaseColumn<R>[]
  rows?: readonly R[]
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { column, label, complete } = ruleWords(views, rule, columns)
  return (
    <DatabasePill on={complete}>
      <DropdownMenu open={open} onOpenChange={onOpenChange}>
        <DropdownMenuTrigger render={<DatabasePillPart />}>
          {column ? (
            <HugeiconsIcon icon={column.icon} aria-hidden="true" />
          ) : null}
          <span className="truncate">
            {rule.or ? <span className="opacity-70">Or </span> : null}
            {ruleSummary(rule, column, label)}
          </span>
          <HugeiconsIcon icon={ArrowDown01Icon} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" width="auto" className="w-64">
          <RuleMenu
            views={views}
            rule={rule}
            column={column}
            label={label}
            rows={rows}
          />
        </DropdownMenuContent>
      </DropdownMenu>
    </DatabasePill>
  )
}

/**
 * The sort keys as menu rows: each key opens to its direction, moving up
 * or down and removing; then adding another key and Clear sort.
 */
function SortMenu<R>({
  views,
  columns,
}: {
  views: DatabaseViews
  /** The sortable columns. */
  columns: readonly DatabaseColumn<R>[]
}) {
  const view = views.active
  const sorts = viewSorts(view)
  const nameOf = (id: string) => {
    const column = columns.find((item) => item.id === id)
    return column ? columnLabel(column, view) : "Removed property"
  }
  const unused = columns.filter(
    (column) => !sorts.some((sort) => sort.column === column.id)
  )
  const move = (index: number, by: -1 | 1) => {
    const next = [...sorts]
    const [key] = next.splice(index, 1)
    next.splice(index + by, 0, key)
    saveSorts(views, next)
  }

  return (
    <>
      <DropdownMenuGroup>
        <DropdownMenuLabel>
          {sorts.length > 1 ? "Sort by, then by" : "Sort by"}
        </DropdownMenuLabel>
        {sorts.map((sort, index) => (
          <DropdownMenuSub key={sort.column}>
            <DropdownMenuSubTrigger>
              <HugeiconsIcon
                icon={sort.dir === "asc" ? SortByUp01Icon : SortByDown01Icon}
                aria-hidden="true"
              />
              <span className="truncate">{nameOf(sort.column)}</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-52">
              <DropdownMenuSegmented
                value={sort.dir}
                onValueChange={(dir: SortDirection) =>
                  saveSorts(
                    views,
                    sorts.map((other, place) =>
                      place === index ? { ...other, dir } : other
                    )
                  )
                }
              >
                <DropdownMenuSegment value="asc">Ascending</DropdownMenuSegment>
                <DropdownMenuSegment value="desc">
                  Descending
                </DropdownMenuSegment>
              </DropdownMenuSegmented>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                closeOnClick={false}
                disabled={index === 0}
                onClick={() => move(index, -1)}
              >
                <HugeiconsIcon icon={ArrowUpDoubleIcon} aria-hidden="true" />
                Move up
              </DropdownMenuItem>
              <DropdownMenuItem
                closeOnClick={false}
                disabled={index === sorts.length - 1}
                onClick={() => move(index, 1)}
              >
                <HugeiconsIcon icon={ArrowDownDoubleIcon} aria-hidden="true" />
                Move down
              </DropdownMenuItem>
              <DropdownMenuItem
                variant="destructive"
                onClick={() =>
                  saveSorts(
                    views,
                    sorts.filter((_, place) => place !== index)
                  )
                }
              >
                <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
                Remove
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ))}
      </DropdownMenuGroup>
      {unused.length ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <HugeiconsIcon icon={PlusSignIcon} aria-hidden="true" />
              Add sort
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-52">
              {unused.map((column) => (
                <DropdownMenuItem
                  key={column.id}
                  onClick={() =>
                    saveSorts(views, [
                      ...sorts,
                      { column: column.id, dir: "asc" },
                    ])
                  }
                >
                  <HugeiconsIcon icon={column.icon} aria-hidden="true" />
                  {columnLabel(column, view)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </>
      ) : null}
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={() => saveSorts(views, [])}>
        <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
        Clear sort
      </DropdownMenuItem>
    </>
  )
}

/**
 * The view's sort inside the Sort button ("↑ Name +1"): the arrow flips
 * the first key's direction, the name opens every key's options.
 */
export function SortPill<R>({
  views,
  columns,
}: {
  views: DatabaseViews
  /** The sortable columns. */
  columns: readonly DatabaseColumn<R>[]
}) {
  const sorts = viewSorts(views.active)
  const words = sortWords(views, columns)
  if (!words) return null
  const { first, name } = words
  const flipped = first.dir === "asc" ? "desc" : "asc"
  return (
    <DatabasePill on>
      <BarTip
        label={first.dir === "asc" ? "Ascending" : "Descending"}
        trigger={
          <DatabasePillPart
            aria-label={`Sort ${name} ${flipped === "asc" ? "ascending" : "descending"}`}
            variant="icon"
            onClick={() =>
              saveSorts(views, [{ ...first, dir: flipped }, ...sorts.slice(1)])
            }
          />
        }
      >
        <HugeiconsIcon
          // Keyed so the arrow turns over with the same arrival motion.
          key={first.dir}
          data-pill-arrival=""
          icon={first.dir === "asc" ? SortByUp01Icon : SortByDown01Icon}
          aria-hidden="true"
        />
      </BarTip>
      <DropdownMenu>
        <DropdownMenuTrigger render={<DatabasePillPart />}>
          <span className="truncate">
            {name}
            {sorts.length > 1 ? (
              <span className="opacity-70"> +{sorts.length - 1}</span>
            ) : null}
          </span>
          <HugeiconsIcon icon={ArrowDown01Icon} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" width="auto" className="w-60">
          <SortMenu views={views} columns={columns} />
        </DropdownMenuContent>
      </DropdownMenu>
    </DatabasePill>
  )
}

import {
  compareMoney,
  displayQuantity,
  formatMoney,
  moneyOf,
} from "@/lib/money"
import { formatPhone } from "@/lib/phone-number"
import { formatBusinessDate, shopDay, shopToday } from "@/lib/shop-time"

import type {
  DatabaseColumnType,
  DatabaseOption,
  DatabaseRuleValue,
  DatabaseValue,
} from "./database-model"

/*
 * The property types behind typed sort and filter rules, like Notion's:
 * for each type, how two values compare, which filter operators it offers
 * (with their words and the input their value needs), how a rule tests a
 * value and how a bare value reads. Pure: no React, no device time zone
 * (dates are shop days, `lib/shop-time.ts`).
 */

/** The input a rule's value needs. */
export type DatabaseRuleInput =
  /** No value: "Is empty", "Is checked". */
  | "none"
  | "text"
  | "number"
  | "money"
  /** A shop day, `YYYY-MM-DD`. */
  | "date"
  /** A count of days: "Within the past 7 days". */
  | "days"
  /** Chosen options (`string[]`). */
  | "options"

export type DatabaseOperator = {
  id: string
  /** The operator's words in a rule: "Contains", "≥", "Is before". */
  label: string
  input: DatabaseRuleInput
}

/** What a rule's test knows besides the values. */
export type DatabaseRuleContext = {
  /** The shop's today, `YYYY-MM-DD` (`shopToday()`). */
  today: string
  /** The column's options, for labels and option order. */
  options?: readonly DatabaseOption[]
}

export type DatabaseTypeSpec = {
  label: string
  /** True when the value counts as empty for this type (sorts last). */
  blank: (value: DatabaseValue) => boolean
  /** Two values that are not blank: negative, zero or positive. */
  compare: (
    a: DatabaseValue,
    b: DatabaseValue,
    options?: readonly DatabaseOption[]
  ) => number
  /**
   * A value that is not blank as one key that orders the same as `compare`
   * (`<` and `>`), when the type has one: the sort reads it once per row
   * instead of once per comparison.
   */
  sortKey?: (value: DatabaseValue) => string | number
  operators: readonly DatabaseOperator[]
  /**
   * Whether a value passes the operator. Called only for a complete rule
   * (`ruleComplete`); an unknown operator passes.
   */
  test: (
    op: string,
    value: DatabaseValue,
    ruleValue: DatabaseRuleValue | undefined,
    context: DatabaseRuleContext
  ) => boolean
  /** The value as plain text: a cell's default, search and chips. */
  display: (value: DatabaseValue, options?: readonly DatabaseOption[]) => string
}

/* ---- Shared value helpers ---------------------------------------------- */

/** Empty: null, blank text, an empty list or a figure that is not one. */
export function isBlankValue(value: DatabaseValue | undefined): boolean {
  if (value === null || value === undefined) return true
  if (typeof value === "number") return !Number.isFinite(value)
  if (typeof value === "string") return value.trim() === ""
  return value.length === 0
}

const collator = new Intl.Collator(undefined, {
  sensitivity: "base",
  numeric: true,
})

/** Text order for people: case- and accent-blind, "Item 9" before "Item 10". */
export function compareText(a: string, b: string): number {
  return collator.compare(a, b)
}

/** A value as one line of text, a list joined with commas. */
export function valueText(value: DatabaseValue | undefined): string {
  if (value === null || value === undefined) return ""
  if (typeof value === "string") return value
  if (typeof value === "number")
    return Number.isFinite(value) ? String(value) : ""
  return value.join(", ")
}

/** Lower-cased for contains and starts-with. */
function folded(text: string) {
  return text.trim().toLocaleLowerCase()
}

/** A value as a list of texts: a list as is, one text as one item. */
function valueList(value: DatabaseValue): string[] {
  if (Array.isArray(value)) return value.filter((item) => item.trim() !== "")
  const text = valueText(value as string | number | null).trim()
  return text ? [text] : []
}

/** A rule's value as a list of chosen texts, blanks dropped. */
function ruleList(value: DatabaseRuleValue | undefined): string[] {
  if (value === null || value === undefined) return []
  if (Array.isArray(value)) return value.filter((item) => item !== "")
  const text = String(value).trim()
  return text ? [text] : []
}

/** A figure from a number or a decimal string; null when it is none. */
export function figureOf(value: DatabaseValue | undefined): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null
  if (typeof value !== "string" || value.trim() === "") return null
  const figure = Number(value.trim().replace(/,/g, ""))
  return Number.isFinite(figure) ? figure : null
}

/** An exact amount at the shop's minor units; null when it is none. */
function amountOf(value: DatabaseValue | undefined): string | null {
  if (typeof value === "number") return moneyOf(value)
  if (typeof value !== "string") return null
  return moneyOf(value.replace(/,/g, ""))
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

/**
 * A value as a shop day, `YYYY-MM-DD`: a business date as is, an instant
 * on the shop's calendar (never the device's). Null when it is neither.
 */
export function dayOf(value: DatabaseValue | undefined): string | null {
  if (typeof value !== "string") return null
  const text = value.trim()
  if (DATE_ONLY.test(text)) return text
  return shopDay(text)
}

/** A shop day moved by whole days, on the calendar (no time zone). */
export function addDays(day: string, days: number): string {
  const [year, month, date] = day.split("-").map(Number)
  const moved = new Date(Date.UTC(year, month - 1, date + days))
  return moved.toISOString().slice(0, 10)
}

/** The option a value names, by its value or its label. */
export function optionFor(
  value: string,
  options: readonly DatabaseOption[] | undefined
): DatabaseOption | undefined {
  return (
    options?.find((option) => option.value === value) ??
    options?.find((option) => option.label === value)
  )
}

/** Whether a cell's text is one of the chosen option values. */
function chosen(
  text: string,
  choices: readonly string[],
  options: readonly DatabaseOption[] | undefined
): boolean {
  return choices.some(
    (choice) => choice === text || optionFor(choice, options)?.label === text
  )
}

/* ---- Operators ---------------------------------------------------------- */

const EMPTY: DatabaseOperator = {
  id: "empty",
  label: "Is empty",
  input: "none",
}
const NOT_EMPTY: DatabaseOperator = {
  id: "not_empty",
  label: "Is not empty",
  input: "none",
}

const TEXT_OPERATORS: readonly DatabaseOperator[] = [
  { id: "contains", label: "Contains", input: "text" },
  { id: "not_contains", label: "Does not contain", input: "text" },
  { id: "is", label: "Is", input: "text" },
  { id: "is_not", label: "Is not", input: "text" },
  { id: "starts_with", label: "Starts with", input: "text" },
  EMPTY,
  NOT_EMPTY,
]

function figureOperators(input: "number" | "money"): DatabaseOperator[] {
  return [
    { id: "eq", label: "=", input },
    { id: "ne", label: "≠", input },
    { id: "gt", label: ">", input },
    { id: "gte", label: "≥", input },
    { id: "lt", label: "<", input },
    { id: "lte", label: "≤", input },
    EMPTY,
    NOT_EMPTY,
  ]
}

const DATE_OPERATORS: readonly DatabaseOperator[] = [
  { id: "is", label: "Is", input: "date" },
  { id: "before", label: "Is before", input: "date" },
  { id: "after", label: "Is after", input: "date" },
  { id: "on_or_before", label: "Is on or before", input: "date" },
  { id: "on_or_after", label: "Is on or after", input: "date" },
  { id: "past_days", label: "Within the past", input: "days" },
  { id: "next_days", label: "Within the next", input: "days" },
  EMPTY,
  NOT_EMPTY,
]

const CHOICE_OPERATORS: readonly DatabaseOperator[] = [
  { id: "any_of", label: "Is any of", input: "options" },
  { id: "none_of", label: "Is none of", input: "options" },
  EMPTY,
  NOT_EMPTY,
]

const LIST_OPERATORS: readonly DatabaseOperator[] = [
  { id: "contains_any", label: "Contains any of", input: "options" },
  { id: "contains_all", label: "Contains all of", input: "options" },
  { id: "not_contains", label: "Does not contain", input: "options" },
  EMPTY,
  NOT_EMPTY,
]

const CHECKBOX_OPERATORS: readonly DatabaseOperator[] = [
  { id: "checked", label: "Is checked", input: "none" },
  { id: "unchecked", label: "Is unchecked", input: "none" },
]

/** Empty and not empty, the same for every type that has them. */
function emptiness(op: string, blank: boolean): boolean | undefined {
  if (op === "empty") return blank
  if (op === "not_empty") return !blank
  return undefined
}

/** A comparison's sign against an operator. */
function signPasses(op: string, sign: number): boolean {
  switch (op) {
    case "eq":
      return sign === 0
    case "ne":
      return sign !== 0
    case "gt":
      return sign > 0
    case "gte":
      return sign >= 0
    case "lt":
      return sign < 0
    case "lte":
      return sign <= 0
    default:
      return true
  }
}

/* ---- The types ---------------------------------------------------------- */

function textSpec(
  label: string,
  display: (text: string) => string = (text) => text
): DatabaseTypeSpec {
  return {
    label,
    blank: isBlankValue,
    compare: (a, b) => compareText(valueText(a), valueText(b)),
    operators: TEXT_OPERATORS,
    test: (op, value, ruleValue) => {
      const text = valueText(value)
      const empty = emptiness(op, text.trim() === "")
      if (empty !== undefined) return empty
      const wanted = folded(valueText(ruleValue as DatabaseValue))
      const have = folded(text)
      switch (op) {
        case "contains":
          return have.includes(wanted)
        case "not_contains":
          return !have.includes(wanted)
        case "is":
          return compareText(have, wanted) === 0
        case "is_not":
          return compareText(have, wanted) !== 0
        case "starts_with":
          return have.startsWith(wanted)
        default:
          return true
      }
    },
    display: (value) => {
      const text = valueText(value)
      return text ? display(text) : ""
    },
  }
}

/** Two keys of one kind: negative, zero or positive. */
function compareKeys(left: string | number, right: string | number): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function figureKey(value: DatabaseValue): number {
  return figureOf(value) ?? 0
}

function figureSpec(
  label: string,
  display: (value: DatabaseValue) => string
): DatabaseTypeSpec {
  return {
    label,
    blank: (value) => figureOf(value) === null,
    compare: (a, b) => compareKeys(figureKey(a), figureKey(b)),
    sortKey: figureKey,
    operators: figureOperators("number"),
    test: (op, value, ruleValue) => {
      const figure = figureOf(value)
      const empty = emptiness(op, figure === null)
      if (empty !== undefined) return empty
      const wanted = figureOf(ruleValue as DatabaseValue)
      if (figure === null || wanted === null) return false
      return signPasses(op, figure < wanted ? -1 : figure > wanted ? 1 : 0)
    },
    display,
  }
}

const moneySpec: DatabaseTypeSpec = {
  label: "Money",
  blank: (value) => amountOf(value) === null,
  // Exact on decimal strings: never compared as floats.
  compare: (a, b) => compareMoney(amountOf(a) ?? "0", amountOf(b) ?? "0"),
  operators: figureOperators("money"),
  test: (op, value, ruleValue) => {
    const amount = amountOf(value)
    const empty = emptiness(op, amount === null)
    if (empty !== undefined) return empty
    const wanted = amountOf(ruleValue as DatabaseValue)
    if (amount === null || wanted === null) return false
    return signPasses(op, compareMoney(amount, wanted))
  },
  display: (value) => {
    const amount = amountOf(value)
    return amount === null ? "" : formatMoney(amount)
  },
}

/**
 * A date's sort key: its shop day, then its instant when it carries a time,
 * so two times on one day keep their order and a day-only value comes first
 * in its day. Both parts sort as text (`YYYY-MM-DD`, ISO UTC).
 */
function dateKey(value: DatabaseValue): string {
  const day = dayOf(value) ?? ""
  if (typeof value !== "string" || DATE_ONLY.test(value.trim())) return day
  const time = new Date(value.trim()).getTime()
  return Number.isFinite(time) ? `${day}|${new Date(time).toISOString()}` : day
}

const dateSpec: DatabaseTypeSpec = {
  label: "Date",
  blank: (value) => dayOf(value) === null,
  // Full timestamps when values carry a time; rules still test shop days.
  compare: (a, b) => compareKeys(dateKey(a), dateKey(b)),
  sortKey: dateKey,
  operators: DATE_OPERATORS,
  test: (op, value, ruleValue, { today }) => {
    const day = dayOf(value)
    const empty = emptiness(op, day === null)
    if (empty !== undefined) return empty
    if (day === null) return false
    if (op === "past_days" || op === "next_days") {
      const days = Math.max(
        0,
        Math.floor(figureOf(ruleValue as DatabaseValue) ?? 0)
      )
      return op === "past_days"
        ? day >= addDays(today, -days) && day <= today
        : day >= today && day <= addDays(today, days)
    }
    const wanted = dayOf(ruleValue as DatabaseValue)
    if (wanted === null) return false
    switch (op) {
      case "is":
        return day === wanted
      case "before":
        return day < wanted
      case "after":
        return day > wanted
      case "on_or_before":
        return day <= wanted
      case "on_or_after":
        return day >= wanted
      default:
        return true
    }
  },
  display: (value) => {
    const day = dayOf(value)
    return day === null ? "" : formatBusinessDate(day, "")
  },
}

function choiceSpec(label: string): DatabaseTypeSpec {
  return {
    label,
    blank: isBlankValue,
    // The options' own order when known (a status's stages), else by text.
    compare: (a, b, options) => {
      const left = valueText(a)
      const right = valueText(b)
      if (options?.length) {
        const rank = (text: string) => {
          const option = optionFor(text, options)
          return option ? options.indexOf(option) : options.length
        }
        const difference = rank(left) - rank(right)
        if (difference) return difference
      }
      return compareText(left, right)
    },
    operators: CHOICE_OPERATORS,
    test: (op, value, ruleValue, { options }) => {
      const text = valueText(value).trim()
      const empty = emptiness(op, text === "")
      if (empty !== undefined) return empty
      const choices = ruleList(ruleValue)
      const hit = text !== "" && chosen(text, choices, options)
      if (op === "any_of") return hit
      if (op === "none_of") return !hit
      return true
    },
    display: (value, options) => {
      const text = valueText(value)
      return optionFor(text, options)?.label ?? text
    },
  }
}

function listSpec(label: string): DatabaseTypeSpec {
  return {
    label,
    blank: (value) => valueList(value).length === 0,
    // By the first item, then by how many.
    compare: (a, b) => {
      const left = valueList(a)
      const right = valueList(b)
      return (
        compareText(left[0] ?? "", right[0] ?? "") || left.length - right.length
      )
    },
    operators: LIST_OPERATORS,
    test: (op, value, ruleValue, { options }) => {
      const items = valueList(value)
      const empty = emptiness(op, items.length === 0)
      if (empty !== undefined) return empty
      const choices = ruleList(ruleValue)
      const has = (choice: string) =>
        items.some((item) => chosen(item, [choice], options))
      switch (op) {
        case "contains_any":
          return choices.some(has)
        case "contains_all":
          return choices.every(has)
        case "not_contains":
          return !choices.some(has)
        default:
          return true
      }
    },
    display: (value, options) =>
      valueList(value)
        .map((item) => optionFor(item, options)?.label ?? item)
        .join(", "),
  }
}

/** Checked: any value but blank, "No", "false", "0" or 0. */
export function isChecked(value: DatabaseValue): boolean {
  if (typeof value === "number") return value !== 0 && Number.isFinite(value)
  if (Array.isArray(value)) return value.length > 0
  const text = folded(valueText(value))
  return text !== "" && text !== "no" && text !== "false" && text !== "0"
}

const checkboxSpec: DatabaseTypeSpec = {
  label: "Checkbox",
  // Unchecked is a value, not an empty one: it sorts with the others.
  blank: () => false,
  // Unchecked first going up, as Notion.
  compare: (a, b) => Number(isChecked(a)) - Number(isChecked(b)),
  sortKey: (value) => Number(isChecked(value)),
  operators: CHECKBOX_OPERATORS,
  test: (op, value) => {
    if (op === "checked") return isChecked(value)
    if (op === "unchecked") return !isChecked(value)
    return true
  },
  display: (value) => (isChecked(value) ? "Yes" : "No"),
}

/** Every property type, keyed by `DatabaseColumnType`. */
export const DATABASE_TYPES: Record<DatabaseColumnType, DatabaseTypeSpec> = {
  text: textSpec("Text"),
  number: figureSpec("Number", (value) => {
    const figure = figureOf(value)
    return figure === null ? "" : figure.toLocaleString()
  }),
  money: moneySpec,
  quantity: figureSpec("Quantity", (value) =>
    figureOf(value) === null ? "" : displayQuantity(valueText(value).trim())
  ),
  date: dateSpec,
  select: choiceSpec("Select"),
  status: choiceSpec("Status"),
  tags: listSpec("Tags"),
  relation: listSpec("Relation"),
  checkbox: checkboxSpec,
  phone: textSpec("Phone", formatPhone),
  email: textSpec("Email"),
  url: textSpec("Link"),
  identifier: textSpec("ID"),
}

/** The operators a type offers, in menu order. */
export function typeOperators(
  type: DatabaseColumnType
): readonly DatabaseOperator[] {
  return DATABASE_TYPES[type].operators
}

/** One operator of a type; undefined when the type has no such operator. */
export function typeOperator(
  type: DatabaseColumnType,
  op: string
): DatabaseOperator | undefined {
  return DATABASE_TYPES[type].operators.find((item) => item.id === op)
}

/**
 * Whether a rule has what its operator needs: a value for a value input
 * (a day count may be 0, a choice list needs one choice). An incomplete
 * rule shows in the toolbar but filters nothing, as in Notion.
 */
export function ruleValueComplete(
  operator: DatabaseOperator,
  value: DatabaseRuleValue | undefined
): boolean {
  switch (operator.input) {
    case "none":
      return true
    case "options":
      return ruleList(value).length > 0
    case "text":
      return valueText(value as DatabaseValue).trim() !== ""
    case "number":
    case "days":
      return figureOf(value as DatabaseValue) !== null
    case "money":
      return amountOf(value as DatabaseValue) !== null
    case "date":
      return dayOf(value as DatabaseValue) !== null
  }
}

/**
 * Two values of a type in a direction, blanks always last (as Notion),
 * whichever way the column sorts.
 */
export function compareTyped(
  type: DatabaseColumnType,
  a: DatabaseValue,
  b: DatabaseValue,
  dir: "asc" | "desc",
  options?: readonly DatabaseOption[]
): number {
  const spec = DATABASE_TYPES[type]
  const blankA = spec.blank(a)
  const blankB = spec.blank(b)
  if (blankA || blankB) return blankA === blankB ? 0 : blankA ? 1 : -1
  const order = spec.compare(a, b, options)
  return dir === "asc" ? order : -order
}

/** The shop's today for rules; tests pass their own. */
export function ruleToday(today?: string): string {
  return today ?? shopToday()
}

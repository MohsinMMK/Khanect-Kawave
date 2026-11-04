import { isValidElement, type MouseEvent, type ReactNode } from "react"

import type { RecordsTableColumn } from "@/components/records-table"
import { ContactListCell, TextCell } from "@/components/register-cells"

/** A heading (read out, not shown) and how to draw it for a record. */
export type RecordListFact<T> = Pick<RecordsTableColumn<T>, "header" | "cell">

/** What one short row of a List says about its record. */
export type RecordListFacts<T> = {
  /** The record's picture, beside both lines. */
  media?: (row: T) => ReactNode
  title: RecordListFact<T>
  /** The line under the title. */
  details: RecordListFact<T>[]
  /** At the row's end, such as an amount. */
  value?: RecordListFact<T>
  /** At the row's end, under the value. */
  status?: RecordListFact<T>
}

/**
 * A row's facts from a table's columns, for a register that names none: the
 * first column titles it and lends its picture, the first status and number
 * sit at its end, and the next two columns make the line under the title.
 */
export function recordListFacts<T>(
  columns: readonly RecordsTableColumn<T>[]
): RecordListFacts<T> {
  const shown = columns.filter((column) => column.kind !== "actions")
  const [title = columns[0], ...others] = shown
  const status = others.find(
    (column) => column.kind === "status" || column.id === "status"
  )
  const value = others.find((column) => column.numeric)
  return {
    media: title.media,
    title,
    status,
    value,
    details: others
      .filter((column) => column !== status && column !== value)
      .slice(0, 2),
  }
}

/** Controls inside a row keep their own click; the row ignores them. */
const ROW_CLICK_IGNORE =
  "a, button, input, select, textarea, label, [role='menuitem'], [role='checkbox'], [data-row-click='ignore']"

/** Whether a click on a record's row means the row itself. */
export function rowClickTarget(event: MouseEvent<Element>) {
  const target = event.target
  if (!(target instanceof Element)) return false
  if (target.closest(ROW_CLICK_IGNORE)) return false
  // Selecting text in a row is not a click on it.
  return !window.getSelection()?.toString()
}

/** Whether a cell's text says nothing: blank, or already the "—" for it. */
function blankText(text: string | null | undefined) {
  const said = text?.trim()
  return !said || said === "—"
}

/** Whether a shared cell will only draw "—". */
function emptyCell(node: ReactNode) {
  if (!isValidElement<{ value?: string | null; main?: string | null }>(node)) {
    return false
  }
  if (node.type === TextCell) return blankText(node.props.value)
  if (node.type === ContactListCell) return blankText(node.props.main)
  return false
}

/** A fact with nothing to say leaves no gap or separator in a List. */
export function factSaid(node: ReactNode) {
  return (
    node !== null &&
    node !== undefined &&
    node !== "" &&
    node !== "—" &&
    !emptyCell(node)
  )
}

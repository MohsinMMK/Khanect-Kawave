import { formatShopTime } from "@/lib/shop-time"
import type { KitchenStation, KitchenTicket, OrderType } from "@/lib/types"

import { optionsSummary } from "./item-options"
import { tableTitle } from "./kitchen-note"
import type { CartLine } from "./sell-cart"
import "./kitchen-ticket.css"

/** One kitchen-relevant change between what the kitchen has and the cart. */
export type KitchenTicketChange = {
  key: string
  label: string
  /** The item's second-language name, printed under the label (0117). */
  localLabel?: string
  /** The line's chosen options, such as "Oat milk, Extra shot" ("" for none). */
  options: string
  /** Positive: make this many more. Negative: stop this many. Zero: a note change. */
  quantity: number
  /** The note the kitchen should read under this entry ("" for none). */
  note: string
  /** The line is new to the kitchen (not a raised quantity). */
  added: boolean
  /** The line's note changed: the entry carries the new note for the whole line. */
  noteChanged: boolean
}

export const ORDER_TYPE_LABELS: Readonly<Record<OrderType, string>> = {
  dine_in: "Dine in",
  takeaway: "Takeaway",
  delivery: "Delivery",
}

export const STATION_LABELS: Readonly<Record<KitchenStation, string>> = {
  kitchen: "Kitchen",
  bar: "Bar",
  counter: "Counter",
}

/** A server ticket's lines in the shape the printer and screen read. */
export function ticketChanges(ticket: KitchenTicket): KitchenTicketChange[] {
  return ticket.lines.map((line, index) => ({
    key: `${ticket.id}:${index}`,
    label: line.label,
    localLabel: line.local_label ?? undefined,
    options: line.options,
    quantity: Number(line.quantity),
    note: line.note,
    added: line.added,
    noteChanged: line.note_changed,
  }))
}

/** "#12 · Table 4 · Dine in · 3 guests", or the customer when no table. */
export function ticketHeading(ticket: {
  order_number: number | null
  order_type: OrderType | null
  table_label: string | null
  guests: number | null
  customer_name: string | null
}) {
  return [
    ticket.order_number ? `#${ticket.order_number}` : undefined,
    tableTitle(ticket.table_label ?? "") || ticket.customer_name?.trim(),
    ticket.order_type ? ORDER_TYPE_LABELS[ticket.order_type] : undefined,
    ticket.guests
      ? `${ticket.guests} ${ticket.guests === 1 ? "guest" : "guests"}`
      : undefined,
  ]
    .filter(Boolean)
    .join(" · ")
}

/** Where the order is now, when it moved since the ticket was sent. */
export function ticketMovedTo(ticket: KitchenTicket) {
  return [
    ticket.moved_order_number ? `#${ticket.moved_order_number}` : "",
    tableTitle(ticket.moved_table ?? ""),
  ]
    .filter(Boolean)
    .join(" · ")
}

function lineQuantity(line: CartLine) {
  if (line.kind !== "accessory") return 1
  const quantity = Number(line.quantity)
  return Number.isFinite(quantity) ? quantity : 0
}

function lineOptions(line: CartLine) {
  return line.kind === "accessory" ? optionsSummary(line.options) : ""
}

function roundQuantity(value: number) {
  return Math.round(value * 1000) / 1000
}

/**
 * What the kitchen needs to hear: new lines, raised quantities, changed notes
 * and lines removed or reduced since the last ticket. `sent` is the cart the
 * kitchen already has (the held lines at resume, empty for a new order).
 * Line keys are the held cart's client line ids, so they are stable. A note
 * that changes on a line the kitchen has gets its own "Note changed" entry for
 * the whole line, so a raised quantity never reads as if the note were only
 * for the extra ones; a cancellation shows the note the kitchen was given.
 */
export function kitchenTicketChanges(
  sent: readonly CartLine[],
  current: readonly CartLine[]
): KitchenTicketChange[] {
  const before = new Map(sent.map((line) => [line.key, line]))
  const changes: KitchenTicketChange[] = []
  for (const line of current) {
    const previous = before.get(line.key)
    before.delete(line.key)
    const note = line.note?.trim() ?? ""
    const previousNote = previous?.note?.trim() ?? ""
    const quantity = roundQuantity(
      lineQuantity(line) - (previous ? lineQuantity(previous) : 0)
    )
    const noteChanged = Boolean(previous) && previousNote !== note
    if (quantity !== 0)
      changes.push({
        key: line.key,
        label: line.label,
        options: lineOptions(line),
        quantity,
        note: noteChanged ? (quantity < 0 ? previousNote : "") : note,
        added: !previous,
        noteChanged: false,
      })
    if (noteChanged)
      changes.push({
        key: line.key,
        label: line.label,
        options: lineOptions(line),
        quantity: 0,
        note: note || "No note",
        added: false,
        noteChanged: true,
      })
  }
  for (const line of before.values()) {
    const quantity = lineQuantity(line)
    if (quantity > 0)
      changes.push({
        key: line.key,
        label: line.label,
        options: lineOptions(line),
        quantity: -quantity,
        note: line.note?.trim() ?? "",
        added: false,
        noteChanged: false,
      })
  }
  return changes
}

export function formatQuantity(value: number) {
  return Number.isInteger(value)
    ? String(value)
    : value.toFixed(3).replace(/0+$/, "")
}

/** The kitchen-facing words for one change, e.g. "2 ×", "+1 more", "Cancel 1". */
export function kitchenChangeText(change: KitchenTicketChange) {
  const amount = formatQuantity(Math.abs(change.quantity))
  if (change.noteChanged) return "Note changed"
  if (change.quantity < 0) return `Cancel ${amount}`
  if (change.added) return `${amount} ×`
  return `+${amount} more`
}

const ROOT_CLASS = "kitchen-ticket-root"
const PAGE_STYLE_ID = "kitchen-ticket-page"
const MM_PER_CSS_PIXEL = 25.4 / 96

function paragraph(text: string, className?: string) {
  const element = document.createElement("p")
  element.textContent = text
  if (className) element.className = className
  return element
}

function waitForPaint() {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve())
  })
}

function changeList(changes: readonly KitchenTicketChange[]) {
  const list = document.createElement("ul")
  for (const change of changes) {
    const item = document.createElement("li")
    if (change.quantity < 0) item.className = "kitchen-ticket-cancel"
    const line = document.createElement("div")
    line.className = "kitchen-ticket-line"
    const amount = document.createElement("span")
    amount.className = "kitchen-ticket-amount"
    amount.textContent = kitchenChangeText(change)
    const label = document.createElement("span")
    label.textContent = change.label
    line.append(amount, label)
    item.append(line)
    if (change.localLabel)
      item.append(paragraph(change.localLabel, "kitchen-ticket-local"))
    if (change.options)
      item.append(paragraph(change.options, "kitchen-ticket-options"))
    if (change.note) item.append(paragraph(change.note, "kitchen-ticket-note"))
    list.append(item)
  }
  return list
}

type TicketSection = {
  title: string
  heading: string
  changes: readonly KitchenTicketChange[]
}

let pendingCleanup: (() => void) | null = null

/**
 * Print a kitchen ticket on the till's printer through the browser print
 * dialog. Built with plain DOM and textContent (no React) so it survives the
 * till remounting for the next order, and staff text is never parsed as HTML.
 * The 80 mm thermal page is measured to its content like Print / PDF.
 */
export async function printKitchenTicket({
  changes,
  tableLabel,
  orderType,
  customerName,
  printedAt = new Date(),
  title = "Kitchen",
}: {
  changes: readonly KitchenTicketChange[]
  tableLabel?: string
  orderType?: OrderType | ""
  customerName?: string
  printedAt?: Date
  /** "Kitchen", or "Kitchen · reprint". */
  title?: string
}) {
  const heading = [
    tableTitle(tableLabel ?? "") || customerName?.trim(),
    orderType ? ORDER_TYPE_LABELS[orderType] : undefined,
  ]
    .filter(Boolean)
    .join(" · ")
  await printSections([{ title, heading, changes }], printedAt)
}

/**
 * Print the tickets one send or sale made: a section per station (Kitchen,
 * Bar, Counter) with a cut line between them, in one print.
 */
export async function printKitchenTickets(
  tickets: readonly KitchenTicket[],
  printedAt = new Date()
) {
  await printSections(
    tickets.map((ticket) => ({
      title: STATION_LABELS[ticket.station],
      heading: ticketHeading(ticket),
      changes: ticketChanges(ticket),
    })),
    printedAt
  )
}

async function printSections(
  sections: readonly TicketSection[],
  printedAt: Date
) {
  const printable = sections.filter((section) => section.changes.length)
  if (!printable.length || typeof window === "undefined") return
  // A print that never reported its end must not leave its ticket and page
  // rule behind, or the next print of anything would print the old ticket.
  pendingCleanup?.()
  document.querySelectorAll(`.${ROOT_CLASS}`).forEach((node) => node.remove())
  document.getElementById(PAGE_STYLE_ID)?.remove()

  const root = document.createElement("div")
  root.className = ROOT_CLASS
  root.setAttribute("aria-hidden", "true")
  root.inert = true
  for (const section of printable) {
    const part = document.createElement("section")
    part.className = "kitchen-ticket-section"
    part.append(paragraph(section.title, "kitchen-ticket-title"))
    if (section.heading)
      part.append(paragraph(section.heading, "kitchen-ticket-table"))
    part.append(paragraph(formatShopTime(printedAt)))
    part.append(changeList(section.changes))
    root.append(part)
  }
  document.body.append(root)

  const page = document.createElement("style")
  page.id = PAGE_STYLE_ID
  const height = Math.max(
    80,
    Math.ceil(root.scrollHeight * MM_PER_CSS_PIXEL) + 10
  )
  page.textContent = `@page { size: 80mm ${height}mm; margin: 4mm; }`
  document.head.append(page)

  // Some phone browsers never send `afterprint`; leaving print mode also ends it.
  const printing =
    typeof window.matchMedia === "function" ? window.matchMedia("print") : null
  const onPrintChange = (event: MediaQueryListEvent) => {
    if (!event.matches) cleanup()
  }
  const cleanup = () => {
    root.remove()
    page.remove()
    window.removeEventListener("afterprint", cleanup)
    printing?.removeEventListener?.("change", onPrintChange)
    if (pendingCleanup === cleanup) pendingCleanup = null
  }
  pendingCleanup = cleanup
  window.addEventListener("afterprint", cleanup)
  printing?.addEventListener?.("change", onPrintChange)
  try {
    await waitForPaint()
    await document.fonts?.ready
    window.print()
  } catch {
    cleanup()
  }
}

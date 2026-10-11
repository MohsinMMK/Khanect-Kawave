/**
 * Duplicate an invoice (posted or draft) into new draft content. A device is
 * sold once, so device lines are never copied: staff scan new units. The
 * customer, accessory and service lines (quantity and unit price) and the
 * customer-visible notes are copied; the customer reference (PO) and the
 * internal memo are cleared, and neither the manual discount, line discounts
 * nor changed payment terms are copied (promotions and the customer's terms
 * apply again to the new invoice). Copied prices are rechecked when the new draft
 * loads: one that differs from today's saved price needs confirmation.
 */
import type {
  InvoiceDraftContent,
  InvoiceDraftLineContent,
} from "@/lib/invoice-drafts"
import type { DocumentView } from "@/lib/types"

export type InvoiceDuplicate = {
  content: InvoiceDraftContent
  /** Device lines left out of the copy. */
  omittedDevices: number
}

/** Shown when every line is a device, so the copy would be empty. */
export const DUPLICATE_ONLY_DEVICES =
  "Only device lines — a device is sold once"

function newLineId(): string {
  return crypto.randomUUID()
}

/** “2.5000” → “2.5” and “1.0000” → “1”, as staff would type it. */
export function plainQuantity(value: string): string {
  return value.includes(".")
    ? value.replace(/0+$/, "").replace(/\.$/, "")
    : value
}

/** Draft content copied from a posted sales invoice. */
export function duplicateInvoiceFromDocument(
  document: Pick<DocumentView, "party_id" | "lines" | "render_document">
): InvoiceDuplicate {
  let omittedDevices = 0
  const lines: InvoiceDraftLineContent[] = []
  for (const line of document.lines) {
    if (line.line_kind === "device" || line.device_id) {
      omittedDevices += 1
      continue
    }
    if (line.line_kind === "service" && line.service_id) {
      lines.push({
        client_line_id: newLineId(),
        kind: "service",
        service_id: line.service_id,
        unit_price: line.unit_price,
      })
      continue
    }
    if (line.line_kind === "accessory" && line.variant_id) {
      const pack = line.identity.pack_version_id ?? null
      lines.push({
        client_line_id: newLineId(),
        kind: "accessory",
        variant_id: line.variant_id,
        // A pack line is sold in its transaction unit at its transaction price.
        quantity: plainQuantity(
          pack
            ? (line.identity.transaction_quantity ?? line.quantity)
            : line.quantity
        ),
        unit_price: pack
          ? (line.identity.transaction_unit_price ?? line.unit_price)
          : line.unit_price,
        pack_version_id: pack,
      })
    }
  }
  return {
    content: {
      party_id: document.party_id,
      memo: null,
      discount_amount: "0.00",
      manual_discount_reason: null,
      warranty_policy_id: null,
      customer_reference: null,
      customer_notes:
        document.render_document?.presentation?.customer_notes?.trim() || null,
      lines,
    },
    omittedDevices,
  }
}

/** Draft content copied from another invoice draft's saved content. */
export function duplicateInvoiceFromDraft(
  content: InvoiceDraftContent
): InvoiceDuplicate {
  const source = content.lines ?? []
  const lines = source
    .filter((line) => line.kind !== "device")
    // Line discounts, like the manual discount, are not copied.
    .map(
      ({ discount_amount: _amount, discount_percent: _percent, ...line }) => ({
        ...line,
        client_line_id: newLineId(),
      })
    )
  return {
    content: {
      party_id: content.party_id ?? null,
      memo: null,
      discount_amount: "0.00",
      manual_discount_reason: null,
      warranty_policy_id: null,
      customer_reference: null,
      customer_notes: content.customer_notes ?? null,
      lines,
    },
    omittedDevices: source.length - lines.length,
  }
}

/** True when the copy would have at least one line. */
export function invoiceHasDuplicableLines(
  lines: readonly { line_kind: string; device_id: string | null }[]
): boolean {
  return lines.some(
    (line) =>
      !line.device_id &&
      (line.line_kind === "accessory" || line.line_kind === "service")
  )
}

/** “N device lines were left out — scan the devices again”, or null for none. */
export function omittedDevicesMessage(count: number): string | null {
  if (count <= 0) return null
  return count === 1
    ? "1 device line was left out — scan the devices again"
    : `${count} device lines were left out — scan the devices again`
}

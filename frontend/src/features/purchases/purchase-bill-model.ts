import {
  databaseTone,
  statusOptions,
} from "@/components/database/database-status"
import type { DatabaseOption } from "@/components/database/database-model"
import { isCancelledDocument, isReversibleDocType } from "@/lib/document-status"
import { can } from "@/lib/permissions"
import { staffLabel } from "@/lib/staff-labels"
import { statusTone } from "@/lib/status-tones"
import type {
  AuthUser,
  DocumentListRow,
  DocumentView,
  Party,
} from "@/lib/types"

import { documentTotal } from "./purchase-bill-search"

/*
 * The plain helpers the purchase sheet, peek and full page share: the
 * layout choice's storage key, the status chip, who may Undo, and the
 * register row a loaded purchase reads as. Kept apart from the component
 * files so those only export components.
 */

/** The sheet's Drawer or Full page choice, shared with the full page. */
export const PURCHASE_LAYOUT_STORAGE_KEY = "kawave.purchases.sheet-layout"

/** A list row that already carries the whole document (older API shape). */
export function isWholeDocument(
  row: DocumentListRow
): row is DocumentListRow & DocumentView {
  const candidate = row as Partial<DocumentView>
  return Array.isArray(candidate.lines) && Array.isArray(candidate.settlements)
}

/**
 * Whether the person may cancel this purchase (Undo). A purchase return is
 * never cancelled; the server refuses it.
 */
export function canUndoPurchase(
  user: Pick<AuthUser, "role" | "capabilities"> | null | undefined,
  bill: DocumentView | undefined
): boolean {
  return Boolean(
    bill &&
    can(user, "document_reverse") &&
    isReversibleDocType(bill.doc_type) &&
    !isCancelledDocument(bill) &&
    !bill.sales_work_item_id &&
    bill.source !== "deposit_apply" &&
    bill.source !== "advance_apply"
  )
}

const BILL_STATUS_OPTIONS: readonly DatabaseOption[] = statusOptions(
  "bill",
  ["posted", "reversed"],
  staffLabel
)

/** A purchase's status as the register's chip shows it. */
export function billStatusOption(status: string): DatabaseOption {
  return (
    BILL_STATUS_OPTIONS.find((option) => option.value === status) ?? {
      value: status,
      label: staffLabel(status),
      tone: databaseTone(statusTone("bill", status)),
    }
  )
}

/**
 * The register row a loaded purchase or return reads as, for its
 * properties: the document's own fields, the register row's party name and
 * total when there is one, otherwise the party looked up and the lines
 * summed.
 */
export function purchaseBillRowOf(
  document: DocumentView,
  fallback?: DocumentListRow,
  parties: readonly Party[] = []
): DocumentListRow {
  const party = document.party_id
    ? parties.find((candidate) => candidate.id === document.party_id)
    : undefined
  return {
    id: document.id,
    doc_type: document.doc_type,
    status: document.status,
    doc_number: document.doc_number,
    party_id: document.party_id,
    originating_document_id: document.originating_document_id,
    posted_at: document.posted_at,
    transaction_date: document.transaction_date ?? fallback?.transaction_date,
    reversed: document.reversed ?? fallback?.reversed,
    party_name: fallback?.party_name ?? party?.display_name ?? null,
    total: fallback?.total ?? documentTotal({ lines: document.lines }),
    item_count: document.lines.filter((line) => line.line_kind !== "account")
      .length,
    lines: document.lines,
  }
}

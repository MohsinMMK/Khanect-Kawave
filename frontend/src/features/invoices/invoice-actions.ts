import type { DocumentActionGroup } from "@/lib/document-actions"
import type { PaymentState } from "@/lib/document-status"
import { isBooksRole } from "@/lib/roles"
import type { DocumentView, FulfillmentWorkspace, Role } from "@/lib/types"
import {
  DUPLICATE_ONLY_DEVICES,
  invoiceHasDuplicableLines,
} from "./invoice-duplicate"
import {
  recordPaymentLinkElement,
  startReturnLinkElement,
  viewCustomerLinkElement,
} from "./invoice-link-elements"

/** After-sales records as the page currently knows them. */
export type InvoiceFulfillmentState =
  | { state: "pending" }
  | { state: "error" }
  | { state: "ready"; workspace: FulfillmentWorkspace }

export type InvoiceActionHandlers = {
  startReplacementSale: () => void
  addFulfillmentRecord: () => void
  issueAllowanceCredit: () => void
  emailInvoice: () => void
  /** Opens the payment reminder dialog. */
  sendReminder: () => void
  /** Opens the public share link dialog. */
  shareLink: () => void
  /** Creates a new invoice draft from this invoice and opens it. */
  duplicateInvoice: () => void
  copyDocumentId: () => void
  reverseInvoice: () => void
}

export type InvoiceActionContext = {
  role: Role | null
  /** Server capabilities; absent for legacy sessions. */
  capabilities?: readonly string[]
  /** True when the sale is reversed (persisted status or a posted reversal). */
  reversed: boolean
  fulfillment: InvoiceFulfillmentState
  /** State of the allowance credit list, which a new proposal needs. */
  allowanceCredits?: "pending" | "error" | "ready"
  /** True while the duplicate draft is being created. */
  duplicating?: boolean
  /**
   * Current receivable state from live balances: `pending` while loading,
   * null when unavailable. Reminders need an open balance.
   */
  paymentState?: PaymentState | null | "pending"
  handlers: InvoiceActionHandlers
}

export const NO_CUSTOMER_ACCOUNT = "No customer account on this invoice"

/** True when the invoice is reversed by status or by its after-sales record. */
export function invoiceIsReversed(
  document: Pick<DocumentView, "status">,
  fulfillment?: Pick<FulfillmentWorkspace, "sale_status"> | null
): boolean {
  return (
    document.status === "reversed" || fulfillment?.sale_status === "reversed"
  )
}

/** Why a new fulfillment record cannot be added, or null when it can. */
export function fulfillmentCreateReason(
  fulfillment: InvoiceFulfillmentState
): string | null {
  if (fulfillment.state === "pending") return "Loading after-sales records…"
  if (fulfillment.state === "error") return "After-sales records unavailable"
  const { workspace } = fulfillment
  if (workspace.sale_status !== "posted")
    return "Reversed sales take no new fulfillment records"
  const hasPhysical = workspace.eligible_lines.some(
    (line) => line.line_kind !== "service"
  )
  const hasService = workspace.eligible_lines.some(
    (line) => line.line_kind === "service"
  )
  if (hasPhysical || (workspace.immediate_services_enabled && hasService))
    return null
  return "No items or enabled services need fulfillment"
}

/** Why a retained-item allowance cannot be proposed from this invoice's facts. */
export function allowanceEligibilityReason(
  document: Pick<DocumentView, "status" | "party_id" | "render_document">,
  reversed = false
): string | null {
  if (reversed) return "Reversed invoices cannot take allowance credits"
  if (document.status !== "posted")
    return "Only posted invoices take allowance credits"
  if (!document.party_id) return NO_CUSTOMER_ACCOUNT
  const snapshot = document.render_document
  if (
    !snapshot ||
    snapshot.snapshot_version <= 0 ||
    !snapshot.lines.some((line) => line.net_amount !== null)
  )
    return "No recorded line entitlements on this invoice"
  return null
}

/** True when the role may see and use the allowance credit workflow. */
export function canIssueAllowanceCredits(
  role: Role | null,
  capabilities?: readonly string[]
): boolean {
  return Boolean(
    role &&
    isBooksRole(role) &&
    (capabilities?.includes("correction_issue") ?? true)
  )
}

/** Why the sale cannot be reversed here, or null when the reversal review may open. */
export function reverseInvoiceReason(
  document: Pick<DocumentView, "sales_work_item_id">,
  context: Pick<InvoiceActionContext, "role" | "reversed" | "fulfillment">
): string | null {
  if (!context.role || !isBooksRole(context.role))
    return "Only owner or accountant can reverse"
  if (context.reversed) return "This invoice is already reversed"
  if (document.sales_work_item_id)
    return "Fulfilled from a sales order — use a return"
  if (context.fulfillment.state === "pending")
    return "Checking after-sales records…"
  if (context.fulfillment.state === "error")
    return "After-sales records unavailable — reload to check"
  if (context.fulfillment.workspace.sale_status !== "posted")
    return "This invoice is already reversed"
  if (
    context.fulfillment.workspace.records.some(
      (record) => record.status !== "cancelled"
    )
  )
    return "Has active fulfillment records"
  return null
}

/** Why a payment reminder cannot be sent now, or null when it can. */
export function reminderReason(
  document: Pick<DocumentView, "status">,
  context: Pick<
    InvoiceActionContext,
    "capabilities" | "reversed" | "paymentState"
  >
): string | null {
  if (!context.capabilities?.includes("delivery_request"))
    return "Your role cannot send reminders"
  if (context.reversed) return "Reversed invoices take no reminders"
  if (document.status !== "posted") return "Only posted invoices take reminders"
  switch (context.paymentState) {
    case "unpaid":
    case "partially_paid":
    case "overdue":
      return null
    case "pending":
      return "Checking the current balance…"
    case "paid":
      return "Nothing is outstanding on this invoice"
    case "not_applicable":
      return "No open balance on this invoice"
    default:
      return "Current balance unavailable — reload to check"
  }
}

/** Why a public link cannot be created for this invoice, or null when it can. */
export function shareLinkReason(
  document: Pick<DocumentView, "status" | "render_document">,
  context: Pick<InvoiceActionContext, "capabilities" | "reversed">
): string | null {
  if (!context.capabilities?.includes("delivery_request"))
    return "Your role cannot share invoice links"
  if (context.reversed) return "Reversed invoices cannot be shared"
  if (document.status !== "posted") return "Only posted invoices can be shared"
  if (!document.render_document)
    return "Document snapshot unavailable — reload before sharing"
  return null
}

function reason(blocked: string | null | undefined): string | undefined {
  return blocked ?? undefined
}

/**
 * The invoice header's Actions menu. Every action stays listed; an
 * unavailable action carries the visible reason. Route actions are links.
 */
export function invoiceActions(
  document: DocumentView,
  context: InvoiceActionContext
): DocumentActionGroup[] {
  const { handlers, reversed } = context
  const partyId = document.party_id
  const returnReason = reversed
    ? "Reversed invoices cannot be returned"
    : document.status !== "posted"
      ? "Only posted invoices can be returned"
      : null
  const allowanceReason = canIssueAllowanceCredits(
    context.role,
    context.capabilities
  )
    ? (allowanceEligibilityReason(document, reversed) ??
      (context.allowanceCredits === "pending"
        ? "Loading allowance credits…"
        : context.allowanceCredits === "error"
          ? "Allowance credits unavailable"
          : null))
    : context.role && isBooksRole(context.role)
      ? "Your role cannot issue corrections"
      : "Only owner or accountant can issue allowance credits"
  const emailReason = !context.capabilities?.includes("delivery_request")
    ? "Your role cannot email documents"
    : !document.render_document || !document.render_document_sha256
      ? "Document snapshot unavailable — reload before emailing"
      : null

  return [
    {
      id: "payment",
      actions: [
        {
          id: "record-payment",
          label: "Record payment",
          link: partyId ? recordPaymentLinkElement(partyId) : undefined,
          disabledReason: partyId ? undefined : NO_CUSTOMER_ACCOUNT,
        },
      ],
    },
    {
      id: "after-sales",
      actions: [
        {
          id: "start-return",
          label: "Start return",
          link: returnReason ? undefined : startReturnLinkElement(document.id),
          disabledReason: reason(returnReason),
        },
        {
          id: "start-replacement-sale",
          label: "Start replacement sale",
          onSelect: handlers.startReplacementSale,
        },
        {
          id: "add-fulfillment",
          label: "Add fulfillment record",
          onSelect: handlers.addFulfillmentRecord,
          disabledReason: reason(fulfillmentCreateReason(context.fulfillment)),
        },
        {
          id: "issue-allowance",
          label: "Issue allowance credit",
          onSelect: handlers.issueAllowanceCredit,
          disabledReason: reason(allowanceReason),
        },
      ],
    },
    {
      id: "share",
      actions: [
        {
          id: "email-invoice",
          label: "Email invoice",
          onSelect: handlers.emailInvoice,
          disabledReason: reason(emailReason),
        },
        {
          id: "send-reminder",
          label: "Send reminder",
          onSelect: handlers.sendReminder,
          disabledReason: reason(reminderReason(document, context)),
        },
        {
          id: "share-link",
          label: "Share link",
          onSelect: handlers.shareLink,
          disabledReason: reason(shareLinkReason(document, context)),
        },
      ],
    },
    {
      id: "duplicate",
      actions: [
        {
          id: "duplicate-invoice",
          label: "Duplicate as new invoice",
          onSelect: handlers.duplicateInvoice,
          disabledReason: !invoiceHasDuplicableLines(document.lines)
            ? DUPLICATE_ONLY_DEVICES
            : context.duplicating
              ? "Creating the new draft…"
              : undefined,
        },
      ],
    },
    {
      id: "record",
      actions: [
        {
          id: "view-customer",
          label: "View customer",
          link: partyId ? viewCustomerLinkElement(partyId) : undefined,
          disabledReason: partyId
            ? undefined
            : "Walk-in sale has no customer profile",
        },
        {
          id: "copy-document-id",
          label: "Copy document ID",
          onSelect: handlers.copyDocumentId,
        },
      ],
    },
    {
      id: "reverse",
      actions: [
        {
          id: "reverse-invoice",
          label: "Reverse invoice",
          variant: "destructive",
          onSelect: handlers.reverseInvoice,
          disabledReason: reason(reverseInvoiceReason(document, context)),
        },
      ],
    },
  ]
}

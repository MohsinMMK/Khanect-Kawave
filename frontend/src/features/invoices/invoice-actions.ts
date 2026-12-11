import {
  ArrowDataTransferHorizontalIcon,
  ArrowTurnBackwardIcon,
  Cancel01Icon,
  Copy01Icon,
  DeliveryTruck01Icon,
  IdIcon,
  Invoice03Icon,
  Link01Icon,
  Mail01Icon,
  MoneyReceive01Icon,
  Notification01Icon,
  ShoppingCart01Icon,
  UserIcon,
} from "@hugeicons/core-free-icons"

import type { DocumentActionGroup } from "@/lib/document-actions"
import { isCancelledDocument, type PaymentState } from "@/lib/document-status"
import { can, type PermissionKey } from "@/lib/permissions"
import { isBooksRole } from "@/lib/roles"
import type {
  DocumentSummary,
  DocumentView,
  FulfillmentWorkspace,
  Role,
} from "@/lib/types"
import { DUPLICATE_ONLY_DEVICES } from "@/features/sales-documents/duplicate-lines"
import { invoiceHasDuplicableLines } from "./invoice-duplicate"
import {
  startExchangeLinkElement,
  startReturnLinkElement,
  viewCustomerLinkElement,
} from "./invoice-link-elements"

/** After-sales records as the page currently knows them. */
export type InvoiceFulfillmentState =
  | { state: "pending" }
  | { state: "error" }
  | { state: "ready"; workspace: FulfillmentWorkspace }

/** Opens the return sheet for an invoice, or its exchange. */
export type StartReturn = (documentId: string, exchange?: boolean) => void

type InvoiceActionHandlers = {
  /** Opens Take payment over the invoice with the amount owed filled in. */
  takePayment: () => void
  /**
   * Opens the return sheet in place; without it, Start return links to the
   * invoices page with the sheet open.
   */
  startReturn?: () => void
  /** The same for an exchange, which goes on to Sell. */
  startExchange?: () => void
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
  /**
   * True when a later payment or credit is applied to the invoice's balance.
   * The server refuses to cancel it then; payment taken with the sale is
   * cancelled with it.
   */
  appliedToBalance?: boolean
  /**
   * False while business settings load: the email dialog reads the shop's
   * paper defaults, so Email waits for them as Print / PDF does.
   */
  settingsSettled?: boolean
  /**
   * False when the server cannot email documents now: Email invoice and Send
   * reminder are left out; Share link stays. Missing means on.
   */
  deliveryOn?: boolean
  handlers: InvoiceActionHandlers
}

const NO_CUSTOMER_ACCOUNT = "No customer account on this invoice"
/** The allowance reason for an invoice saved without item amounts. */
export const NO_CREDIT_AMOUNTS = "This invoice has no item amounts to credit"

/** Whether the person has a per-person permission (role default or owner change). */
function allows(
  context: Pick<InvoiceActionContext, "role" | "capabilities">,
  key: PermissionKey
): boolean {
  if (!context.role) return false
  return can(
    {
      role: context.role,
      capabilities: context.capabilities
        ? [...context.capabilities]
        : undefined,
    },
    key
  )
}

/**
 * True when the invoice is cancelled. A cancel keeps the sale `posted` beside
 * a posted reversal, so the server's `reversed` flag on the document or its
 * register row decides; a reversed status or after-sales record agrees.
 */
export function invoiceIsReversed(
  document: Pick<DocumentView, "status" | "reversed"> | null | undefined,
  fulfillment?: Pick<FulfillmentWorkspace, "sale_status"> | null,
  row?: Pick<DocumentSummary, "status" | "reversed"> | null
): boolean {
  return (
    isCancelledDocument(document) ||
    isCancelledDocument(row) ||
    fulfillment?.sale_status === "reversed"
  )
}

/** Why a new fulfillment record cannot be added, or null when it can. */
export function fulfillmentCreateReason(
  fulfillment: InvoiceFulfillmentState
): string | null {
  if (fulfillment.state === "pending")
    return "Loading delivery and return records…"
  if (fulfillment.state === "error")
    return "Delivery and return records unavailable"
  const { workspace } = fulfillment
  if (workspace.sale_status !== "posted")
    return "Cancelled sales take no new delivery or pickup records"
  const hasPhysical = workspace.eligible_lines.some(
    (line) => line.line_kind !== "service"
  )
  const hasService = workspace.eligible_lines.some(
    (line) => line.line_kind === "service"
  )
  if (hasPhysical || (workspace.immediate_services_enabled && hasService))
    return null
  return "No items or services need a delivery or pickup record"
}

/** Why a retained-item allowance cannot be proposed from this invoice's facts. */
export function allowanceEligibilityReason(
  document: Pick<DocumentView, "status" | "party_id" | "render_document">,
  reversed = false
): string | null {
  if (reversed) return "Cancelled invoices cannot take credit notes"
  if (document.status !== "posted")
    return "Drafts can't take credit notes. Save the invoice first."
  if (!document.party_id) return NO_CUSTOMER_ACCOUNT
  const snapshot = document.render_document
  if (
    !snapshot ||
    snapshot.snapshot_version <= 0 ||
    !snapshot.lines.some((line) => line.net_amount !== null)
  )
    return NO_CREDIT_AMOUNTS
  return null
}

/** True when the person may see and use the allowance credit workflow. */
export function canIssueAllowanceCredits(
  role: Role | null,
  capabilities?: readonly string[]
): boolean {
  return Boolean(
    role &&
    isBooksRole(role) &&
    allows({ role, capabilities }, "correction_issue")
  )
}

/** Why the sale cannot be reversed here, or null when the reversal review may open. */
export function reverseInvoiceReason(
  document: Pick<DocumentView, "sales_work_item_id">,
  context: Pick<
    InvoiceActionContext,
    "role" | "capabilities" | "reversed" | "fulfillment" | "appliedToBalance"
  >
): string | null {
  if (!context.role || !isBooksRole(context.role))
    return "Only owner or accountant can cancel an invoice"
  if (!allows(context, "document_reverse"))
    return "You do not have permission to cancel invoices"
  if (context.reversed) return "This invoice is already cancelled"
  if (document.sales_work_item_id)
    return "Made from a sales order — use a return"
  if (context.appliedToBalance)
    return "A later payment or credit is applied — use a return or refund"
  if (context.fulfillment.state === "pending")
    return "Checking after-sales records…"
  if (context.fulfillment.state === "error")
    return "Delivery and return records unavailable — reload to check"
  if (context.fulfillment.workspace.sale_status !== "posted")
    return "This invoice is already cancelled"
  if (
    context.fulfillment.workspace.records.some(
      (record) => record.status !== "cancelled"
    )
  )
    return "Has delivery or pickup records"
  return null
}

/** Why a payment reminder cannot be sent now, or null when it can. */
export function reminderReason(
  document: Pick<DocumentView, "status">,
  context: Pick<
    InvoiceActionContext,
    "role" | "capabilities" | "reversed" | "paymentState"
  >
): string | null {
  if (!allows(context, "delivery_request"))
    return "You do not have permission to send reminders"
  if (context.reversed) return "Cancelled invoices take no reminders"
  if (document.status !== "posted")
    return "Drafts can't take reminders. Save the invoice first."
  switch (context.paymentState) {
    case "unpaid":
    case "partially_paid":
    case "overdue":
      return null
    case "pending":
      return "Checking the current balance…"
    case "paid":
      return "Nothing is still owed on this invoice"
    case "not_applicable":
      return "No balance to pay on this invoice"
    default:
      return "Current balance unavailable — reload to check"
  }
}

/** Why Take payment over the invoice cannot open now, or null when it can. */
function owedReason(
  context: Pick<InvoiceActionContext, "reversed" | "paymentState">
): string | null {
  if (context.reversed) return "Cancelled invoices take no payments"
  switch (context.paymentState) {
    case "unpaid":
    case "partially_paid":
    case "overdue":
      return null
    case "pending":
      return "Checking the current balance…"
    case "paid":
      return "Nothing is still owed on this invoice"
    case "not_applicable":
      return "No balance to pay on this invoice"
    default:
      return "Current balance unavailable — reload to check"
  }
}

/** Why a public link cannot be created for this invoice, or null when it can. */
export function shareLinkReason(
  document: Pick<DocumentView, "status" | "render_document">,
  context: Pick<InvoiceActionContext, "role" | "capabilities" | "reversed">
): string | null {
  if (!allows(context, "delivery_request"))
    return "You do not have permission to share invoice links"
  if (context.reversed) return "Cancelled invoices cannot be shared"
  if (document.status !== "posted")
    return "Drafts can't be shared. Save the invoice first."
  if (!document.render_document)
    return "This invoice could not be loaded. Reload, then share again."
  return null
}

function reason(blocked: string | null | undefined): string | undefined {
  return blocked ?? undefined
}

/**
 * The invoice header's Actions menu. Every action stays listed; an
 * unavailable action carries the visible reason. Route actions are links.
 * Email invoice and Send reminder are left out while the server cannot
 * email documents.
 */
export function invoiceActions(
  document: DocumentView,
  context: InvoiceActionContext
): DocumentActionGroup[] {
  const { handlers, reversed } = context
  const partyId = document.party_id
  const returnReason = !allows(context, "sale_return")
    ? "You do not have permission to take returns"
    : reversed
      ? "Cancelled invoices cannot be returned"
      : document.status !== "posted"
        ? "Drafts can't be returned. Save the invoice first."
        : null
  const exchangeReason =
    returnReason ??
    (allows(context, "sales_document_issue")
      ? null
      : "You do not have permission to complete sales")
  const allowanceReason = canIssueAllowanceCredits(
    context.role,
    context.capabilities
  )
    ? (allowanceEligibilityReason(document, reversed) ??
      (context.allowanceCredits === "pending"
        ? "Loading credit notes…"
        : context.allowanceCredits === "error"
          ? "Credit notes unavailable"
          : null))
    : context.role && isBooksRole(context.role)
      ? "You do not have permission to give credit notes"
      : "Only owner or accountant can give credit notes"
  const paymentReason = !allows(context, "customer_payment_record")
    ? "You do not have permission to record customer payments"
    : !partyId
      ? NO_CUSTOMER_ACCOUNT
      : owedReason(context)
  const emailReason = !allows(context, "delivery_request")
    ? "You do not have permission to email documents"
    : !document.render_document || !document.render_document_sha256
      ? "This invoice could not be loaded. Reload, then email again."
      : context.settingsSettled === false
        ? "Loading shop settings…"
        : null

  return [
    {
      id: "payment",
      actions: [
        {
          id: "record-payment",
          label: "Take payment",
          icon: MoneyReceive01Icon,
          onSelect: handlers.takePayment,
          disabledReason: reason(paymentReason),
        },
      ],
    },
    {
      id: "after-sales",
      actions: [
        {
          id: "start-return",
          label: "Start return",
          icon: ArrowTurnBackwardIcon,
          onSelect: handlers.startReturn,
          link:
            returnReason || handlers.startReturn
              ? undefined
              : startReturnLinkElement(document.id),
          disabledReason: reason(returnReason),
        },
        {
          id: "start-exchange",
          label: "Exchange items",
          icon: ArrowDataTransferHorizontalIcon,
          onSelect: handlers.startExchange,
          link:
            exchangeReason || handlers.startExchange
              ? undefined
              : startExchangeLinkElement(document.id),
          disabledReason: reason(exchangeReason),
        },
        {
          id: "start-replacement-sale",
          label: "Start replacement sale",
          icon: ShoppingCart01Icon,
          onSelect: handlers.startReplacementSale,
        },
        {
          id: "add-fulfillment",
          label: "Record delivery or pickup",
          icon: DeliveryTruck01Icon,
          onSelect: handlers.addFulfillmentRecord,
          disabledReason: reason(fulfillmentCreateReason(context.fulfillment)),
        },
        {
          id: "issue-allowance",
          label: "Give a credit note",
          icon: Invoice03Icon,
          onSelect: handlers.issueAllowanceCredit,
          disabledReason: reason(allowanceReason),
        },
      ],
    },
    {
      id: "share",
      actions: [
        ...(context.deliveryOn === false
          ? []
          : [
              {
                id: "email-invoice",
                label: "Email invoice",
                icon: Mail01Icon,
                onSelect: handlers.emailInvoice,
                disabledReason: reason(emailReason),
              },
              {
                id: "send-reminder",
                label: "Send reminder",
                icon: Notification01Icon,
                onSelect: handlers.sendReminder,
                disabledReason: reason(reminderReason(document, context)),
              },
            ]),
        {
          id: "share-link",
          label: "Share link",
          icon: Link01Icon,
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
          icon: Copy01Icon,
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
          icon: UserIcon,
          link: partyId ? viewCustomerLinkElement(partyId) : undefined,
          disabledReason: partyId
            ? undefined
            : "Walk-in sale has no customer profile",
        },
        {
          id: "copy-document-id",
          label: "Copy support reference",
          icon: IdIcon,
          onSelect: handlers.copyDocumentId,
        },
      ],
    },
    {
      id: "reverse",
      actions: [
        {
          id: "reverse-invoice",
          label: "Cancel invoice",
          icon: Cancel01Icon,
          variant: "destructive",
          onSelect: handlers.reverseInvoice,
          disabledReason: reason(reverseInvoiceReason(document, context)),
        },
      ],
    },
  ]
}

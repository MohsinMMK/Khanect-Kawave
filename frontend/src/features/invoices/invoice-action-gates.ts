import { documentDeliveryOn } from "@/features/documents/document-delivery-on"
import { useAuth } from "@/lib/auth"
import { moneyEqual } from "@/lib/money"
import { can } from "@/lib/permissions"
import type { DocumentSummary } from "@/lib/types"
import {
  invoiceIsReversed,
  reminderReason,
  shareLinkReason,
} from "./invoice-actions"
import {
  usePanelDocument,
  usePanelPayment,
  usePrintSetup,
} from "./invoice-panel-model"

/**
 * Which of the invoice's one-tap actions this person can take now: Take
 * payment, Email, Remind and Share link. The chips, the invoice page's
 * panel and its title band all read these, so a role without the right
 * sees none of them anywhere.
 */
export function useInvoiceActionGates(
  documentId: string,
  row: DocumentSummary | undefined
) {
  const { user } = useAuth()
  const document = usePanelDocument(documentId)
  const view = document.data
  const payment = usePanelPayment(documentId, row, view)
  const print = usePrintSetup()
  const sale = (row?.doc_type ?? view?.doc_type) === "sale"
  const reversed = invoiceIsReversed(view, null, row)
  const partyId = row?.party_id ?? view?.party_id ?? null
  const owed =
    sale &&
    payment.outstanding !== null &&
    !moneyEqual(payment.outstanding, "0.00")
  const context = {
    role: user?.role ?? null,
    capabilities: user?.capabilities,
    reversed,
    paymentState: payment.state ?? null,
  }
  const deliveryOn = documentDeliveryOn(user)
  return {
    sale,
    deliveryOn,
    payment,
    canPay: owed && Boolean(partyId) && can(user, "customer_payment_record"),
    canEmail:
      sale &&
      deliveryOn &&
      can(user, "delivery_request") &&
      Boolean(view?.render_document && view.render_document_sha256) &&
      !print.settings.isPending,
    canRemind:
      sale && deliveryOn && view ? !reminderReason(view, context) : false,
    canShare: sale && view ? !shareLinkReason(view, context) : false,
  }
}

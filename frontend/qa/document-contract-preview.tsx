/// <reference types="vite/client" />
import { createRoot } from "react-dom/client"
import { InvoicePrint } from "../src/features/documents/invoice-print"
import { CustomerInvoice } from "../src/features/documents/customer-invoice"
import type { DocumentView } from "../src/lib/types"
import type { RenderDocument } from "../src/lib/render-document"
import "../src/index.css"
import "../src/features/documents/sales-invoice.css"

const snapshot: RenderDocument = {
  contract_version: 1,
  document_id: "fixture-invoice",
  document_type: "sale",
  document_number: "KW-SI-00000042",
  snapshot_version: 1,
  identity_provenance: "recorded_at_issue",
  issuer: {
    name: "Kawave fixture shop",
    address: "Synthetic business address, Doha",
    phone: "+974 4000 0000",
    email: "shop@example.test",
  },
  party_id: "fixture-customer",
  customer: {
    name: "Fictional Retail Company",
    address: "Synthetic customer address, Doha",
    phone: "+974 4000 0001",
    email: "accounts@example.test",
  },
  currency: "QAR",
  issued_at: "2026-10-02T09:00:00Z",
  tax_status: "not_configured",
  tax_applied: false,
  lines: [
    {
      line_no: 1,
      line_kind: "accessory",
      quantity: "3.0000",
      unit_price: "7.00",
      gross_amount: "21.00",
      net_amount: "19.99",
      identity: {
        recorded_at_posting: true,
        brand: null,
        product_name: "USB-C cable",
        variant_name: "Braided",
        sku: "FIXTURE-CABLE",
        service_name: null,
        base_unit_name: "Piece",
        base_unit_symbol: "pc",
        pack_name: null,
        pack_symbol: null,
        transaction_quantity: null,
        transaction_unit_price: null,
        imeis: [],
        serial: null,
      },
    },
  ],
  amounts: { subtotal: "21.00", discount: "1.01", tax: "0.00", total: "19.99" },
  original_on_account: "4.99",
  terms: {
    payment_terms_days: 14,
    due_on: "2026-10-16",
    provenance: "recorded",
  },
  references: { originating_document_id: null, linked_document_id: null },
}
const document: DocumentView = {
  id: snapshot.document_id,
  doc_type: "sale",
  status: "posted",
  doc_number: snapshot.document_number,
  period_id: null,
  party_id: snapshot.party_id,
  originating_document_id: null,
  linked_document_id: null,
  currency: "QAR",
  memo: "PRIVATE INTERNAL FIXTURE NOTE",
  offset_amount: null,
  posted_at: snapshot.issued_at,
  journal_id: null,
  tax_status: snapshot.tax_status,
  tax_applied: false,
  lines: [],
  journal_lines: [],
  settlements: [
    {
      id: "fixture-payment",
      method: "bank",
      amount: "15.00",
      terminal_reference: "FIXTURE-TRANSFER",
      cash_session_id: null,
    },
  ],
  original_on_account: "4.99",
  render_document: snapshot,
}
export function DocumentContractPreview() {
  return (
    <main className="flex min-w-0 flex-col gap-6 p-4 md:p-8">
      <div className="no-print flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-heading text-xl font-semibold">
            Document contract v1 fixture
          </h1>
          <p className="text-sm text-muted-foreground">
            Synthetic browser evidence. No backend posting, account or delivery
            acceptance.
          </p>
        </div>
        <InvoicePrint
          document={document}
          preferenceScope="synthetic-business:synthetic-staff"
        />
      </div>
      <div className="min-w-0 overflow-auto">
        <div className="invoice-paper">
          <CustomerInvoice document={document} template="detailed" />
        </div>
      </div>
    </main>
  )
}
const root = window.document.getElementById("root")
if (!root) throw new Error("Missing fixture root")
createRoot(root).render(<DocumentContractPreview />)

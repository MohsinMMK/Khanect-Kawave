import {
  viewRules,
  type DatabaseView,
} from "@/components/database/database-model"
import type {
  DatabaseEmptyWords,
  DatabaseViewDefinition,
} from "@/components/database/use-database-register-page"
import { Button } from "@/components/ui/button"
import type { DocumentSummary } from "@/lib/types"

import {
  invoiceColumns,
  invoicePaymentLabel,
  invoiceQueryOf,
  invoiceScopeOf,
} from "./invoice-database"
import { INVOICE_PAYMENT_FILTERS } from "./invoice-search"

/*
 * What the Invoices register says and shows per view: Invoices or Returns
 * columns and words, which rows a view holds, and its empty messages.
 */

export const returnsView = (view: DatabaseView) =>
  invoiceScopeOf(view) === "sale_return"
// Under Returns only returns show, and under the others only invoices.
export const invoiceInView = (row: DocumentSummary, view: DatabaseView) =>
  (row.doc_type === "sale_return") === returnsView(view)
export const paymentStateOf = (value: string) =>
  INVOICE_PAYMENT_FILTERS.find((state) => state === value)

/** What follows the Invoices or Returns view: columns and words. */
export function scopeDefinition(
  returns: boolean
): Required<DatabaseViewDefinition<DocumentSummary>> {
  const label = returns ? "Returns" : "Invoices"
  return {
    columns: invoiceColumns(returns),
    noun: returns ? ["return", "returns"] : ["invoice", "invoices"],
    search: {
      label: returns
        ? "Search returns or customers"
        : "Search invoices or customers",
      placeholder: returns
        ? "Find return number or customer"
        : "Find invoice number or customer",
    },
    loadError: {
      title: `Could not load ${label.toLocaleLowerCase()}`,
      recovery: `${label} could not be loaded. Check the connection and try again.`,
    },
  }
}

/**
 * Returns is what the view lists, not a narrowing of it. New is the bar's
 * action, so a first-use Invoices offers the secondary counter sale and
 * Returns points back to the invoices.
 */
export function invoicesEmptyWords(
  { searched, view }: { searched: boolean; view: DatabaseView },
  next: { openSale: () => void; browseInvoices: () => void }
): DatabaseEmptyWords {
  const returns = returnsView(view)
  const filtered =
    searched ||
    Object.entries(view.filters).some(
      ([id, values]) => id !== "type" && values.length
    ) ||
    viewRules(view).length > 0
  if (!filtered)
    return returns
      ? {
          title: "No returns yet",
          description: "Returns start from a saved invoice.",
          filtered: false,
          action: (
            <Button
              type="button"
              variant="outline"
              onClick={next.browseInvoices}
            >
              Browse invoices
            </Button>
          ),
        }
      : {
          title: "No invoices yet",
          description: "Saved invoices appear here.",
          filtered: false,
          action: (
            <Button type="button" variant="outline" onClick={next.openSale}>
              New sale
            </Button>
          ),
        }
  const { payment } = invoiceQueryOf(view, "")
  if (payment.length && !viewRules(view).length)
    return {
      title: `No ${payment
        .map((state) => invoicePaymentLabel(state).toLocaleLowerCase())
        .join(" or ")} invoices`,
      description: "No invoice matches this payment status.",
      filtered: true,
    }
  return {
    title: `No matching ${returns ? "returns" : "invoices"}`,
    description: searched
      ? `Try another ${returns ? "return" : "invoice"} number or customer.`
      : "Try other dates or filters.",
    filtered: true,
  }
}

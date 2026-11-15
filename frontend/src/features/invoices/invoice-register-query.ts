import type {
  CustomPropertyFilter,
  CustomPropertySort,
} from "@/lib/custom-properties"
import type { RegisterSort } from "@/lib/types"
import type { InvoicePaymentFilter } from "./invoice-search"

/** One server query behind a register view. */
export type RegisterQuery = {
  scope: "sale" | "sale_return"
  /** The debounced search text written to the URL. */
  settledSearch: string
  /**
   * The first and last shop day the view asks for (the Today chip and the
   * Date column's rules); unset ends are open.
   */
  dateFrom: string | undefined
  dateTo: string | undefined
  /** Empty means every payment state. */
  payment: readonly InvoicePaymentFilter[]
  sort: RegisterSort
  /** The view's rules on the shop's own properties the server applies. */
  cpFilters: readonly CustomPropertyFilter[]
  /** A first sort key on one of the shop's own properties. */
  cpSort: CustomPropertySort | null
  limit: number
}

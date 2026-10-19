import { useMemo } from "react"
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query"

import { formatBusinessDate } from "@/features/invoices/invoice-register"
import type {
  RegisterPaymentMethod,
  RegisterRecordStatus,
  RegisterSettlement,
} from "@/lib/api-registers"
import { formatQar } from "@/lib/money"
import { uniquePageRows } from "@/lib/register-state"
import { businessQueryKey } from "@/lib/session-runtime"

import { PAYMENT_METHODS, RECORD_STATUSES } from "./money-search"

/**
 * Register state shared by the Payments, Expenses and Trade-ins registers:
 * server pages with Load more, the date range filter and the status and
 * payment method words. Search, columns and URL sort values are shared
 * (`@/lib/use-url-search-text`, `@/lib/register-state`).
 */

/** Rows per server page. */
export const REGISTER_PAGE_SIZE = 50

type RegisterPage<R> = { rows: R[]; has_more: boolean; total: number }

/**
 * Pages of one register query. A new sort, filter or search keeps the
 * current rows on screen until its own rows arrive. The key sits under
 * `["documents"]`, so every posting that refreshes documents refreshes the
 * register too.
 */
export function useRegisterPages<R extends { id: string }>({
  name,
  query,
  enabled = true,
  fetchPage,
}: {
  /** For example "payment-register". */
  name: string
  /** Everything the server filters on; it becomes part of the query key. */
  query: object
  enabled?: boolean
  fetchPage: (offset: number, signal: AbortSignal) => Promise<RegisterPage<R>>
}) {
  const pages = useInfiniteQuery({
    queryKey: businessQueryKey([
      "documents",
      name,
      JSON.stringify(query),
    ] as const),
    placeholderData: keepPreviousData,
    initialPageParam: 0,
    enabled,
    getNextPageParam: (lastPage: RegisterPage<R>, all: RegisterPage<R>[]) =>
      lastPage.has_more
        ? all.reduce((count, page) => count + page.rows.length, 0)
        : undefined,
    queryFn: ({ pageParam, signal }) => fetchPage(pageParam, signal),
  })
  const rows = useMemo(() => uniquePageRows(pages.data?.pages), [pages.data])
  return {
    pages,
    rows,
    total: pages.data?.pages[0]?.total ?? rows.length,
    // Load more belongs to the query on screen, not the one being replaced.
    hasMore: Boolean(pages.hasNextPage) && !pages.isPlaceholderData,
  }
}

/** Filter chips for an applied date range. */
export function dateRangeChips(
  from: string | undefined,
  to: string | undefined,
  onClear: (patch: { from?: undefined; to?: undefined }) => void
) {
  return [
    ...(from
      ? [
          {
            key: "from",
            kind: "From",
            label: formatBusinessDate(from),
            clearLabel: "Clear from date",
            onClear: () => onClear({ from: undefined }),
          },
        ]
      : []),
    ...(to
      ? [
          {
            key: "to",
            kind: "To",
            label: formatBusinessDate(to),
            clearLabel: "Clear to date",
            onClear: () => onClear({ to: undefined }),
          },
        ]
      : []),
  ]
}

export function recordStatusLabel(status: RegisterRecordStatus) {
  return status === "cancelled" ? "Cancelled" : "Saved"
}

export const RECORD_STATUS_OPTIONS = RECORD_STATUSES.map((status) => ({
  value: status,
  label: recordStatusLabel(status),
}))

export function paymentMethodLabel(method: RegisterPaymentMethod) {
  switch (method) {
    case "cash":
      return "Cash"
    case "card_terminal":
      return "Card"
    case "bank_transfer":
      return "Bank transfer"
  }
}

export const PAYMENT_METHOD_OPTIONS = PAYMENT_METHODS.map((method) => ({
  value: method,
  label: paymentMethodLabel(method),
}))

/** "Cash, Card" for a register cell; "—" when nothing was paid. */
export function methodsText(methods: readonly RegisterPaymentMethod[]) {
  return methods.length ? methods.map(paymentMethodLabel).join(", ") : "—"
}

/** One settlement line for a record sheet: "Card QAR 50.00 · Ref 1234". */
export function settlementText(settlement: RegisterSettlement) {
  const reference = settlement.terminal_reference?.trim()
  return [
    `${paymentMethodLabel(settlement.method)} ${formatQar(settlement.amount)}`,
    reference ? `Ref ${reference}` : null,
  ]
    .filter(Boolean)
    .join(" · ")
}

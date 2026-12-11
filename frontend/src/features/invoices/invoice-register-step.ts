import { useNavigate, useRouterState } from "@tanstack/react-router"

/**
 * What an invoice page opened from the register keeps in history state:
 * the invoices the register's view showed, in its order.
 */
export type InvoiceStepState = { invoiceIds?: readonly string[] }

/**
 * History state for opening an invoice page from the register, so the page
 * can step to the previous and next row. Pass the rows the register's view
 * shows, in order: `navigate({ to, params, state: invoiceStepState(ids) })`.
 */
export function invoiceStepState(ids: readonly string[] | undefined) {
  return <T extends object>(previous: T): T =>
    ids?.length ? { ...previous, invoiceIds: [...ids] } : previous
}

/**
 * Previous and next for an invoice page opened from the register; null when
 * the page was opened on its own (a link, a fresh tab), so the arrows stay
 * hidden. Each step replaces the page in history, so Back still returns to
 * the register.
 */
export function useInvoiceStep(
  documentId: string
): { onPrevious?: () => void; onNext?: () => void } | null {
  const navigate = useNavigate()
  const ids = useRouterState({
    select: (state) => (state.location.state as InvoiceStepState).invoiceIds,
  })
  const index = ids ? ids.indexOf(documentId) : -1
  if (!ids || index < 0 || ids.length < 2) return null
  const open = (id: string) =>
    void navigate({
      to: "/documents/$documentId",
      params: { documentId: id },
      state: invoiceStepState(ids),
      replace: true,
    })
  return {
    onPrevious: index > 0 ? () => open(ids[index - 1]) : undefined,
    onNext: index < ids.length - 1 ? () => open(ids[index + 1]) : undefined,
  }
}

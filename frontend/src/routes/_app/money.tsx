import { createFileRoute, useSearch } from "@tanstack/react-router"

import { MoneyWorkspace } from "@/features/money/money-workspace"
import { prefetchPosWorkspace } from "@/lib/prefetch"

type MoneyTask =
  | "receipt"
  | "payment"
  | "cash"
  | "customer-payment"
  | "customer-deposit"
  | "customer-deposit-refund"
  | "supplier-payment"
  | "supplier-advance"
  | "supplier-advance-refund"
  | "cash-shift"
  | "cash-movement"
  | "expense"
  | "expense-categories"
  | "card-settlement"
  | "due-queue"

const moneyTaskValues = new Set<MoneyTask>([
  "receipt",
  "payment",
  "cash",
  "customer-payment",
  "customer-deposit",
  "customer-deposit-refund",
  "supplier-payment",
  "supplier-advance",
  "supplier-advance-refund",
  "cash-shift",
  "cash-movement",
  "expense",
  "expense-categories",
  "card-settlement",
  "due-queue",
])

export const Route = createFileRoute("/_app/money")({
  loader: ({ context }) => prefetchPosWorkspace(context.queryClient),
  validateSearch: (search: Record<string, unknown>) => ({
    task: moneyTaskValues.has(String(search.task) as MoneyTask)
      ? (search.task as MoneyTask)
      : undefined,
    party: typeof search.party === "string" ? search.party : undefined,
  }),
  component: MoneyRoute,
})

function MoneyRoute() {
  const search = useSearch({ from: "/_app/money" })
  return (
    <MoneyWorkspace
      key={`${search.task ?? "actions"}:${search.party ?? ""}`}
      initialTab={search.task}
      initialPartyId={search.party}
    />
  )
}

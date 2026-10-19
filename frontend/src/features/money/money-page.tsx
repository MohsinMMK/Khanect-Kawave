import { useCallback, useMemo, useState } from "react"
import {
  MoneyReceive01Icon,
  MoneySend01Icon,
  ReceiptDollarIcon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons"

import {
  RegisterViewTabs,
  type RegisterViewDefinition,
} from "@/components/register-view-tabs"
import { Tabs } from "@/components/ui/tabs"
import type {
  WorkspaceToolbarMoreAction,
  WorkspaceToolbarPrimaryAction,
} from "@/components/workspace-toolbar"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { useRegisterTabs } from "@/lib/register-preferences"
import { isBooksRole } from "@/lib/roles"
import {
  MONEY_ACTIONS,
  type MoneyActionId,
  type MoneyTask,
} from "./money-model"
import { ExpensesRegister, PaymentsRegister } from "./money-registers"
import type { MoneySearch, MoneyView } from "./money-search"
import { MoneyWorkspace, type MoneySaved } from "./money-workspace"

/**
 * Cash & payments: the Payments and Expenses registers as view tabs in one
 * header, Payments first. Each view has one primary task; every other money
 * task sits under More. Tasks open through `task` in the URL as a record
 * sheet over the register; a saved payment or expense opens in its register.
 */

const MONEY_VIEWS: readonly RegisterViewDefinition<MoneyView>[] = [
  {
    value: "payments",
    label: "Payments",
    description: "Every saved payment in and out",
    icon: Wallet01Icon,
  },
  {
    value: "received",
    label: "Money in",
    description: "Customer payments, deposits and refunds received",
    icon: MoneyReceive01Icon,
  },
  {
    value: "paid",
    label: "Money out",
    description: "Supplier payments, advances and deposit refunds",
    icon: MoneySend01Icon,
  },
  {
    value: "expenses",
    label: "Expenses",
    description: "Shop costs such as rent, fuel and repairs",
    icon: ReceiptDollarIcon,
  },
]

/** Cashiers see their own customer payments; supplier money and expenses are books work. */
const CASHIER_MONEY_VIEWS = MONEY_VIEWS.filter(
  (item) => item.value === "payments"
)
const DEFAULT_BOOKS_TABS: readonly MoneyView[] = ["payments", "expenses"]
const DEFAULT_CASHIER_TABS: readonly MoneyView[] = ["payments"]

/** Each view's one primary task and its short phone label. */
const PRIMARY_TASKS: Record<
  MoneyView,
  { id: MoneyActionId; label: string; shortLabel: string }
> = {
  payments: {
    id: "customer-payment",
    label: "Take payment",
    shortLabel: "Take",
  },
  received: {
    id: "customer-payment",
    label: "Take payment",
    shortLabel: "Take",
  },
  paid: { id: "supplier-payment", label: "Pay supplier", shortLabel: "Pay" },
  expenses: { id: "expense", label: "Record expense", shortLabel: "Add" },
}

type HeldTask = { task: MoneyTask; party?: string }

export function MoneyPage({
  search,
  onSearchChange,
  onSearchPush,
}: {
  search: MoneySearch
  onSearchChange: (patch: Partial<MoneySearch>) => void
  /** The same change as a new history entry (a record's full page). */
  onSearchPush?: (patch: Partial<MoneySearch>) => void
}) {
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  const views = books ? MONEY_VIEWS : CASHIER_MONEY_VIEWS
  const tabs = useRegisterTabs(
    books ? "kawave.money.tabs" : "kawave.money.cashier-tabs",
    views,
    books ? DEFAULT_BOOKS_TABS : DEFAULT_CASHIER_TABS
  )
  const view: MoneyView = views.some((item) => item.value === search.view)
    ? (search.view ?? "payments")
    : "payments"
  // A view opened from a link shows its tab even when the viewer removed it.
  const shownTabs = tabs.tabs.includes(view)
    ? tabs.tabs
    : views
        .map((item) => item.value)
        .filter((value) => value === view || tabs.tabs.includes(value))

  const openView = useCallback(
    (next: MoneyView) =>
      onSearchChange({
        view: next === "payments" ? undefined : next,
        payment: undefined,
        expense: undefined,
      }),
    [onSearchChange]
  )

  const available = useMemo(
    () =>
      MONEY_ACTIONS.filter(
        (action) =>
          (!action.requiresBooks || books) &&
          (!action.permission || can(user, action.permission))
      ),
    [books, user]
  )
  const primaryTask = PRIMARY_TASKS[view]
  const primary = available.find((action) => action.id === primaryTask.id)
  const openTask = (task: MoneyActionId) =>
    onSearchChange({ task, party: undefined })
  const primaryAction: WorkspaceToolbarPrimaryAction | null = primary
    ? {
        label: primaryTask.label,
        shortLabel: primaryTask.shortLabel,
        onClick: () => openTask(primary.id),
      }
    : null
  const moreActions: WorkspaceToolbarMoreAction[] = available
    .filter((action) => action.id !== primary?.id)
    .map((action) => ({
      label: action.label,
      onSelect: () => openTask(action.id),
    }))

  // The open task stays mounted while its sheet animates closed.
  const [held, setHeld] = useState<HeldTask | null>(
    search.task ? { task: search.task, party: search.party } : null
  )
  if (
    search.task &&
    (held?.task !== search.task || held?.party !== search.party)
  ) {
    setHeld({ task: search.task, party: search.party })
  }

  const showSaved = (saved: MoneySaved) => {
    if (saved.kind === "expense") {
      onSearchChange({
        task: undefined,
        party: undefined,
        view: "expenses",
        expense: saved.id,
        payment: undefined,
      })
      return
    }
    onSearchChange({
      task: undefined,
      party: undefined,
      view: view === "expenses" ? undefined : search.view,
      payment: saved.id,
      expense: undefined,
    })
  }

  const tabList = (
    <RegisterViewTabs
      label="Cash & payments views"
      views={views}
      tabs={shownTabs}
      active={view}
      onOpen={openView}
      onAdd={tabs.add}
      onRemove={tabs.remove}
    />
  )
  const registerProps = {
    search,
    onSearchChange,
    onSearchPush,
    tabs: tabList,
    primaryAction,
    moreActions,
  }

  return (
    <Tabs value={view} onValueChange={(value) => openView(value as MoneyView)}>
      {view === "expenses" ? (
        <ExpensesRegister {...registerProps} />
      ) : (
        <PaymentsRegister
          view={view}
          customerOnly={!books}
          {...registerProps}
        />
      )}
      {held ? (
        <MoneyWorkspace
          key={`${held.task}:${held.party ?? ""}`}
          initialTab={held.task}
          initialPartyId={held.party}
          open={Boolean(search.task)}
          onTaskClosed={() => {
            if (search.task || search.party)
              onSearchChange({ task: undefined, party: undefined })
          }}
          onCloseComplete={() => setHeld(null)}
          onSaved={showSaved}
          onTaskChange={openTask}
        />
      ) : null}
    </Tabs>
  )
}

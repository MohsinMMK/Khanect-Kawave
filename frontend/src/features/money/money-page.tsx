import { useCallback, useMemo, useState } from "react"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import { ReceiptDollarIcon, Wallet01Icon } from "@hugeicons/core-free-icons"

import { HeldByAddress } from "@/components/held-by-address"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import type {
  WorkspaceToolbarMoreAction,
  WorkspaceToolbarPrimaryAction,
} from "@/components/workspace-toolbar"
import { useIsMobile } from "@/hooks/use-mobile"
import { useAuth } from "@/lib/auth"
import { isBooksRole } from "@/lib/roles"
import {
  availableMoneyActions,
  type MoneyActionId,
  type MoneyTask,
} from "./money-model"
import { ExpensesRegister, PaymentsRegister } from "./money-registers"
import type { MoneySearch, MoneyView } from "./money-search"
import { MoneyWorkspace, type MoneySaved } from "./money-workspace"

/**
 * Cash & payments: the Payments and Expenses databases behind one register
 * switch in the title band, Payments first (Money in and Money out are views
 * of the Payments database). Each register has one primary task, started by
 * the database's New; every other money task sits under More. Tasks open
 * through `task` in the URL as a record sheet over the register; a saved
 * payment or expense opens in its register.
 */

const MONEY_VIEWS: readonly {
  value: MoneyView
  label: string
  icon: IconSvgElement
}[] = [
  { value: "payments", label: "Payments", icon: Wallet01Icon },
  { value: "expenses", label: "Expenses", icon: ReceiptDollarIcon },
]

/** Cashiers see their own customer payments; supplier money and expenses are books work. */
const CASHIER_MONEY_VIEWS = MONEY_VIEWS.filter(
  (item) => item.value === "payments"
)

/** Each register's one primary task and its short phone label. */
const PRIMARY_TASKS: Record<
  "payments" | "expenses",
  { id: MoneyActionId; label: string; shortLabel: string }
> = {
  payments: {
    id: "customer-payment",
    label: "Take payment",
    shortLabel: "Take",
  },
  expenses: { id: "expense", label: "Record expense", shortLabel: "Record" },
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
  const phone = useIsMobile()
  const views = books ? MONEY_VIEWS : CASHIER_MONEY_VIEWS
  // Money in and Money out are views of Payments now; an old link to one
  // (`view=received`) opens that view once, through the register's legacy
  // links.
  const view: MoneyView = views.some((item) => item.value === search.view)
    ? (search.view ?? "payments")
    : "payments"

  const openView = useCallback(
    (next: MoneyView) =>
      onSearchChange({
        view: next === "payments" ? undefined : next,
        payment: undefined,
        expense: undefined,
      }),
    [onSearchChange]
  )

  const available = useMemo(() => availableMoneyActions(user), [user])
  const primaryTask =
    PRIMARY_TASKS[view === "expenses" ? "expenses" : "payments"]
  const openTask = (task: MoneyActionId) =>
    onSearchChange({ task, party: undefined })
  const actionFor = (task: {
    id: MoneyActionId
    label: string
    shortLabel: string
  }): WorkspaceToolbarPrimaryAction | null =>
    available.some((action) => action.id === task.id)
      ? {
          label: task.label,
          shortLabel: task.shortLabel,
          onClick: () => openTask(task.id),
        }
      : null
  const primaryAction = actionFor(primaryTask)
  const moreActions: WorkspaceToolbarMoreAction[] = available
    .filter((action) => action.id !== primaryTask.id)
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
      view: undefined,
      payment: saved.id,
      expense: undefined,
    })
  }

  // The register switch (DESIGN.md "Register page"): toolbar tabs in the
  // title band. The band shows `view` on phones and `actions` from the
  // tablet breakpoint, so the switch goes in the one that shows. A cashier
  // has one register and no switch.
  const tabList =
    views.length > 1 ? (
      <TabsList variant="toolbar" aria-label="Cash & payments views">
        {views.map((item) => (
          <TabsTrigger key={item.value} value={item.value}>
            <HugeiconsIcon icon={item.icon} aria-hidden="true" />
            {item.label}
          </TabsTrigger>
        ))}
      </TabsList>
    ) : null
  const registerProps = {
    search,
    onSearchChange,
    onSearchPush,
    titleBand: phone ? { view: tabList } : { actions: tabList },
    primaryAction,
    moreActions,
  }

  return (
    <Tabs value={view} onValueChange={(value) => openView(value as MoneyView)}>
      {view === "expenses" ? (
        <ExpensesRegister {...registerProps} />
      ) : (
        <PaymentsRegister customerOnly={!books} {...registerProps} />
      )}
      {held ? (
        <HeldByAddress keys={["task", "party"]}>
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
        </HeldByAddress>
      ) : null}
    </Tabs>
  )
}

import { useMemo, type ReactNode } from "react"
import { useNavigate } from "@tanstack/react-router"
import { Wallet01Icon } from "@hugeicons/core-free-icons"

import { makeView } from "@/components/database/database-model"
import type { DatabaseRegisterPlace } from "@/components/database/use-database-register-page"
import { DatabaseBody } from "@/components/ui/database"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { InvoicesPage } from "@/features/invoices/invoices-page"
import { ExpensesRegister } from "@/features/money/money-registers"
import { HeldCartsList } from "@/features/sell/held-carts-list"
import { useIsMobile } from "@/hooks/use-mobile"
import { useAuth } from "@/lib/auth"
import { useShop } from "@/lib/business-type"
import { isBooksRole } from "@/lib/roles"

import { DayLists } from "./day-lists"
import type { TillSearch, TillTab } from "./till-search"
import { ZReportsRegister } from "./z-reports-register"

/** Today first; the rest of the history is one view away. */
const TODAY = { date: ["today"] }
// A return is paid back at once, so it has no due date or payment state.
const RETURN_HIDDEN = ["due", "payment", "outstanding"]
const VIEWS = {
  sales: {
    storageKey: "kawave.till.sales.views.v1",
    defaults: [
      makeView({
        id: "today",
        name: "Today",
        layout: "table",
        filters: TODAY,
        hidden: ["due"],
      }),
      makeView({ id: "all", name: "All sales", layout: "table" }),
    ],
  },
  returns: {
    storageKey: "kawave.till.returns.views.v1",
    defaults: [
      makeView({
        id: "today",
        name: "Today",
        layout: "table",
        filters: { ...TODAY, type: ["sale_return"] },
        hidden: RETURN_HIDDEN,
      }),
      makeView({
        id: "all",
        name: "All returns",
        layout: "table",
        filters: { type: ["sale_return"] },
        hidden: RETURN_HIDDEN,
      }),
    ],
  },
  expenses: {
    storageKey: "kawave.till.expenses.views.v1",
    defaults: [
      makeView({
        id: "today",
        name: "Today",
        layout: "table",
        filters: TODAY,
        hidden: ["account"],
      }),
      makeView({
        id: "all",
        name: "All expenses",
        layout: "table",
        hidden: ["account"],
      }),
    ],
  },
} as const

/**
 * The Till: the day's sales, held sales, returns, expenses and Z reports,
 * each the register it already is elsewhere, opened on today. Expenses are
 * books work, so cashiers have no tab for them.
 */
export function TillPage({
  search,
  onSearchChange,
  onSearchPush,
}: {
  search: TillSearch
  onSearchChange: (patch: Partial<TillSearch>) => void
  /** The same change as a new history entry (a record's full page). */
  onSearchPush: (patch: Partial<TillSearch>) => void
}) {
  const { user } = useAuth()
  const { features } = useShop()
  const navigate = useNavigate()
  const phone = useIsMobile()
  const books = user ? isBooksRole(user.role) : false
  const tables = features.table_service
  const labels: [TillTab, string][] = [
    ["sales", "Sales"],
    ["held", tables ? "Orders" : "Held"],
    ["returns", "Returns"],
    ...(books ? ([["expenses", "Expenses"]] as [TillTab, string][]) : []),
    ["z-reports", "Z reports"],
    ["day", "Day"],
  ]
  const tab: TillTab =
    labels.find(([value]) => value === search.tab)?.[0] ?? "sales"

  const tabs: ReactNode = (
    <TabsList variant={phone ? "scroll" : "toolbar"} aria-label="Till views">
      {labels.map(([value, label]) => (
        <TabsTrigger key={value} value={value}>
          {label}
        </TabsTrigger>
      ))}
    </TabsList>
  )
  const titleBand = phone ? { view: tabs } : { actions: tabs }
  const place = (views: DatabaseRegisterPlace["views"], pin: TillTab) => ({
    title: "Till",
    icon: Wallet01Icon,
    views,
    titleBand,
    pin: { tab: pin },
  })
  // The expense register's columns follow its place, so it is made once.
  const expensePlace = useMemo(
    () => ({
      title: "Till",
      icon: Wallet01Icon,
      views: VIEWS.expenses,
      titleBand: {},
      pin: { tab: "expenses" },
    }),
    []
  )

  return (
    <Tabs
      value={tab}
      onValueChange={(value) =>
        onSearchChange({
          tab: value === "sales" ? undefined : (value as TillTab),
          q: undefined,
          invoice: undefined,
          expense: undefined,
          session: undefined,
        })
      }
      className="min-w-0"
    >
      {tab === "sales" || tab === "returns" ? (
        <InvoicesPage
          key={tab}
          search={search}
          onSearchChange={onSearchChange}
          place={place(VIEWS[tab], tab)}
        />
      ) : tab === "held" ? (
        <>
          <WorkspaceToolbar
            titleBand
            title="Till"
            titleIcon={Wallet01Icon}
            {...titleBand}
          />
          <DatabaseBody>
            <HeldCartsList
              everyones={books || tables}
              tables={tables}
              locked={false}
              isLocked={() => false}
              onResume={(order) =>
                void navigate({ to: "/sell", search: { order } })
              }
            />
          </DatabaseBody>
        </>
      ) : tab === "day" ? (
        <>
          <WorkspaceToolbar
            titleBand
            title="Till"
            titleIcon={Wallet01Icon}
            {...titleBand}
          />
          <DatabaseBody>
            <DayLists canEdit={books} />
          </DatabaseBody>
        </>
      ) : tab === "expenses" ? (
        <ExpensesRegister
          search={search}
          onSearchChange={({ q, expense }) => onSearchChange({ q, expense })}
          onSearchPush={({ expense }) => onSearchPush({ expense })}
          titleBand={titleBand}
          primaryAction={{
            label: "Record expense",
            onClick: () =>
              void navigate({ to: "/money", search: { task: "expense" } }),
          }}
          moreActions={[]}
          place={expensePlace}
        />
      ) : (
        <ZReportsRegister
          place={{ title: "Till", icon: Wallet01Icon, titleBand, pin: {} }}
          search={search}
          onSearchChange={onSearchChange}
        />
      )}
    </Tabs>
  )
}

import {
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyContent,
} from "@/components/ui/empty"
import { useCallback, useEffect, useRef, useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Invoice01Icon,
} from "@hugeicons/core-free-icons"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { RecordPanel } from "@/components/ui/record-panel"
import { SectionTitle } from "@/components/workspace-heading"
import { PermissionAlert } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import {
  Item,
  ItemGroup,
  ItemMedia,
  ItemContent,
  ItemTitle,
  ItemActions,
} from "@/components/ui/item"
import { useAuth } from "@/lib/auth"
import { isBooksRole } from "@/lib/roles"
import { AccountsPanel } from "./accounting-accounts"
import { JournalPanel } from "./accounting-journal"
import { OpeningPanel } from "./accounting-opening"
import { PeriodsPanel } from "./accounting-periods"
import { ReportsPanel } from "./accounting-reports"
import { REPORTS } from "./accounting-model"

type AccountingAction =
  | "reports"
  | "journal"
  | "opening"
  | "periods"
  | "accounts"
const groups: {
  title: string
  actions: { id: AccountingAction; label: string }[]
}[] = [
  {
    title: "Reports",
    actions: [{ id: "reports", label: "Financial reports" }],
  },
  {
    title: "Entries",
    actions: [
      { id: "journal", label: "Manual journal" },
      { id: "opening", label: "Opening balances" },
    ],
  },
  {
    title: "Setup",
    actions: [
      { id: "periods", label: "Accounting periods" },
      { id: "accounts", label: "Chart of accounts" },
    ],
  },
]

export function AccountingWorkspace({
  newPeriodOpen = false,
}: {
  newPeriodOpen?: boolean
}) {
  const { user } = useAuth()
  const [selected, setSelected] = useState<AccountingAction | null>(
    newPeriodOpen ? "periods" : null
  )
  const [search, setSearch] = useState("")
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const updateBusy = useCallback((nextBusy: boolean) => {
    busyRef.current = nextBusy
    setBusy(nextBusy)
  }, [])
  const previousAction = useRef<AccountingAction | null>(null)
  const title = groups
    .flatMap((group) => group.actions)
    .find((action) => action.id === selected)?.label
  const report = selected === "reports"
  const visibleGroups = groups
    .map((group) => ({
      ...group,
      actions: group.actions.filter((action) =>
        `${group.title} ${action.label} ${action.id === "reports" ? REPORTS.map((report) => report.label).join(" ") : ""}`
          .toLocaleLowerCase()
          .includes(search.trim().toLocaleLowerCase())
      ),
    }))
    .filter((group) => group.actions.length)
  useEffect(() => {
    if (selected) {
      const heading = document.getElementById("accounting-action-title")
      heading?.focus()
      heading?.scrollIntoView?.({ block: "start" })
    } else if (previousAction.current)
      document
        .getElementById(`accounting-action-${previousAction.current}`)
        ?.focus()
  }, [selected])
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <WorkspaceToolbar
        title="Accounting"
        titleIcon={Invoice01Icon}
        search={
          user && isBooksRole(user.role) && !selected
            ? {
                label: "Search accounting actions",
                placeholder: "Search accounting actions…",
                type: "search",
                clearLabel: "Clear accounting search",
                value: search,
                onValueChange: setSearch,
              }
            : undefined
        }
      />
      {!user || !isBooksRole(user.role) ? (
        <PermissionAlert action="view reports or post journals" />
      ) : selected ? (
        <section
          className="flex min-w-0 flex-col gap-6"
          aria-labelledby="accounting-action-title"
        >
          <header className="flex items-center gap-3">
            <Button
              variant="outline"
              size="icon"
              className="size-12 shrink-0 [&_svg]:size-6"
              aria-label="Back to accounting actions"
              disabled={busy}
              onClick={() => {
                if (busyRef.current) return
                previousAction.current = selected
                setSelected(null)
              }}
            >
              <HugeiconsIcon
                icon={ArrowLeft01Icon}
                className="rtl:rotate-180"
                aria-hidden="true"
              />
            </Button>
            <SectionTitle
              id="accounting-action-title"
              tabIndex={-1}
              className="outline-none"
            >
              {report ? "Financial reports" : title}
            </SectionTitle>
          </header>
          {report ? <ReportsPanel /> : null}
          {selected === "periods" ? (
            <PeriodsPanel
              initialCreating={newPeriodOpen}
              onBusyChange={updateBusy}
            />
          ) : null}
          {selected === "journal" ? (
            <JournalPanel onBusyChange={updateBusy} />
          ) : null}
          {selected === "opening" ? (
            <OpeningPanel onBusyChange={updateBusy} />
          ) : null}
          {selected === "accounts" ? (
            <AccountsPanel onBusyChange={updateBusy} />
          ) : null}
        </section>
      ) : (
        <section
          aria-label="Accounting actions"
          className="flex min-w-0 flex-col gap-6"
        >
          <div className="flex flex-col gap-6" aria-live="polite">
            {visibleGroups.map((group) => (
              <section
                key={group.title}
                aria-label={group.title}
                className="p-3 sm:p-4"
              >
                <SectionTitle className="mb-2">{group.title}</SectionTitle>
                <RecordPanel variant="muted" className="overflow-visible">
                  <ItemGroup role="list">
                    {group.actions.map((action) => (
                      <div key={action.id} role="listitem">
                        <Item
                          size="sm"
                          id={`accounting-action-${action.id}`}
                          render={<button type="button" />}
                          interactive="button"
                          className="flex-nowrap text-start"
                          onClick={() => setSelected(action.id)}
                        >
                          <ItemMedia variant="icon">
                            <HugeiconsIcon
                              icon={Invoice01Icon}
                              aria-hidden="true"
                            />
                          </ItemMedia>
                          <ItemContent>
                            <ItemTitle>{action.label}</ItemTitle>
                          </ItemContent>
                          <ItemActions>
                            <HugeiconsIcon
                              icon={ArrowRight01Icon}
                              className="text-muted-foreground rtl:rotate-180"
                              size={16}
                              aria-hidden="true"
                            />
                          </ItemActions>
                        </Item>
                      </div>
                    ))}
                  </ItemGroup>
                </RecordPanel>
              </section>
            ))}
            {!visibleGroups.length ? (
              <Empty className="min-h-64">
                <EmptyHeader>
                  <EmptyTitle>No matching actions</EmptyTitle>
                </EmptyHeader>
                <EmptyContent>
                  <Button variant="ghost" onClick={() => setSearch("")}>
                    Clear search
                  </Button>
                </EmptyContent>
              </Empty>
            ) : null}
          </div>
        </section>
      )}
    </div>
  )
}

import { useCallback, useLayoutEffect, useRef, useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"

import { PermissionAlert } from "@/components/query-state"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { useFitBandLabels } from "@/hooks/use-fit-band-labels"
import { useIsMobile } from "@/hooks/use-mobile"
import { useAuth } from "@/lib/auth"
import { isBooksRole } from "@/lib/roles"

import { AccountsRegister } from "./accounting-accounts"
import { JournalPanel } from "./accounting-journal"
import { OpeningPanel } from "./accounting-opening"
import { PeriodsRegister } from "./accounting-periods"
import { ReportsPanel } from "./accounting-reports"
import { reportSearchPatch } from "./accounting-search"
import {
  ACCOUNTING_PAGE,
  ACCOUNTING_VIEWS,
  type AccountingSearch,
  type AccountingView,
} from "./accounting-views"

/**
 * Accounting: one title band whose register switch holds reports, the
 * chart of accounts, periods, the manual journal and opening balances.
 * Accounts and periods are shared database pages (`DatabaseRegisterPage`)
 * whose rows open in the side peek or, by the layout choice, on their full
 * page in place; the journal and opening balances stay step-by-step tasks
 * and reports are a read-only statement page (`DatabaseStatementPage`). While a task is saving, the
 * switch stays put so nothing half-posted is left behind.
 */
export function AccountingWorkspace({
  search,
  onSearchChange,
  onSearchPush,
}: {
  search: AccountingSearch
  onSearchChange: (patch: Partial<AccountingSearch>) => void
  onSearchPush?: (patch: Partial<AccountingSearch>) => void
}) {
  const { user } = useAuth()
  const isMobile = useIsMobile()
  const [switchElement, setSwitchElement] = useState<HTMLElement | null>(null)
  useFitBandLabels(switchElement)
  const requestedView: AccountingView =
    search.task === "new-period"
      ? "periods"
      : search.task === "new-account"
        ? "accounts"
        : (search.view ?? "reports")
  // While something saves, its view stays on screen even if a link (the
  // account menu's Open books) asks for another; the request waits.
  const [busyView, setBusyView] = useState<AccountingView | null>(null)
  const view = busyView ?? requestedView
  const viewRef = useRef(view)
  useLayoutEffect(() => {
    viewRef.current = view
  })
  const busyRef = useRef(false)
  const updateBusy = useCallback((nextBusy: boolean) => {
    busyRef.current = nextBusy
    setBusyView(nextBusy ? viewRef.current : null)
  }, [])
  const busy = busyView !== null

  const openView = (next: AccountingView) => {
    if (busyRef.current || next === view) return
    onSearchChange({
      view: next === "reports" ? undefined : next,
      q: undefined,
      account: undefined,
      period: undefined,
      task: undefined,
      // Leaving Reports drops its statement; coming back opens Trial balance.
      ...reportSearchPatch("trial_balance"),
    })
  }
  /**
   * The period peek stays open beside the register, so another period
   * waits while a close or reopen is saving. Open books (`task`) saving
   * hands over its new period, which goes through.
   */
  const holdPeriod =
    (write: (patch: Partial<AccountingSearch>) => void) =>
    (patch: Partial<AccountingSearch>) => {
      if (
        busyRef.current &&
        !search.task &&
        patch.period !== undefined &&
        patch.period !== search.period
      )
        return
      write(patch)
    }
  /**
   * A link's `task` alone picks the section (`?task=new-period`), so
   * closing or saving New keeps the section in the URL as it drops the
   * task.
   */
  const keepSection =
    (
      section: "accounts" | "periods",
      write: (patch: Partial<AccountingSearch>) => void
    ) =>
    (patch: Partial<AccountingSearch>) =>
      write(
        search.task && "task" in patch && patch.task === undefined
          ? { view: section, ...patch }
          : patch
      )

  if (!user || !isBooksRole(user.role))
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <WorkspaceToolbar
          titleBand
          title={ACCOUNTING_PAGE.title}
          titleIcon={ACCOUNTING_PAGE.icon}
        />
        <PermissionAlert action="view reports or post journals" />
      </div>
    )

  // The register switch: in the title band on wider screens, its own row
  // on phones. Every view shows its name while the band has room; when the
  // title, the switch and More would not fit on one line, the other views
  // show their icon alone (`useFitBandLabels`, as Warranty does).
  const registerSwitch = (
    <TabsList
      ref={isMobile ? undefined : setSwitchElement}
      variant={isMobile ? "scroll" : "toolbar"}
      aria-label="Accounting views"
    >
      {ACCOUNTING_VIEWS.map((option) => (
        <TabsTrigger
          key={option.value}
          value={option.value}
          aria-label={option.label}
          disabled={busy && option.value !== view}
        >
          <HugeiconsIcon icon={option.icon} aria-hidden="true" />
          <span
            aria-hidden="true"
            className={
              isMobile || option.value === view
                ? undefined
                : "in-data-[labels=icons]:sr-only"
            }
          >
            {option.label}
          </span>
        </TabsTrigger>
      ))}
    </TabsList>
  )
  const titleBand = {
    view: registerSwitch,
    actions: isMobile ? undefined : registerSwitch,
  }

  return (
    <Tabs
      value={view}
      onValueChange={(value) => openView(value as AccountingView)}
      className="min-w-0"
    >
      {view === "accounts" ? (
        <AccountsRegister
          search={search}
          onSearchChange={keepSection("accounts", onSearchChange)}
          onSearchPush={
            onSearchPush ? keepSection("accounts", onSearchPush) : undefined
          }
          titleBand={titleBand}
          onBusyChange={updateBusy}
        />
      ) : null}
      {view === "periods" ? (
        <PeriodsRegister
          search={search}
          onSearchChange={holdPeriod(keepSection("periods", onSearchChange))}
          onSearchPush={
            onSearchPush
              ? holdPeriod(keepSection("periods", onSearchPush))
              : undefined
          }
          titleBand={titleBand}
          onBusyChange={updateBusy}
        />
      ) : null}
      {view === "reports" ? (
        <ReportsPanel
          search={search}
          onSearchChange={onSearchChange}
          onSearchPush={onSearchPush}
          titleBand={titleBand}
        />
      ) : null}
      {view === "journal" || view === "opening" ? (
        <div className="flex min-w-0 flex-col gap-4">
          <WorkspaceToolbar
            titleBand
            title={ACCOUNTING_PAGE.title}
            titleIcon={ACCOUNTING_PAGE.icon}
            view={titleBand.view}
            actions={titleBand.actions}
            moreLabel={ACCOUNTING_PAGE.moreLabel}
          />
          {view === "journal" ? (
            <JournalPanel onBusyChange={updateBusy} />
          ) : null}
          {view === "opening" ? (
            <OpeningPanel onBusyChange={updateBusy} />
          ) : null}
        </div>
      ) : null}
    </Tabs>
  )
}

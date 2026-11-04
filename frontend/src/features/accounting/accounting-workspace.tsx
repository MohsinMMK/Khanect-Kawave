import { useCallback, useLayoutEffect, useRef, useState } from "react"
import { Invoice01Icon } from "@hugeicons/core-free-icons"

import { RegisterContent } from "@/components/register-content"
import { PermissionAlert } from "@/components/query-state"
import { useInPlaceRecordPage } from "@/components/record-page-model"
import { useSheetLayout } from "@/components/record-sheet-model"
import { RegisterViewTabs } from "@/components/register-view-tabs"
import { Tabs } from "@/components/ui/tabs"
import {
  WorkspaceToolbar,
  type WorkspaceToolbarMoreAction,
} from "@/components/workspace-toolbar"
import { useAuth } from "@/lib/auth"
import { useRegisterTabs } from "@/lib/register-preferences"
import { isBooksRole } from "@/lib/roles"
import { useUrlSearchText } from "@/lib/use-url-search-text"

import {
  AccountSheet,
  AccountsRegister,
  NewAccountSheet,
} from "./accounting-accounts"
import { JournalPanel } from "./accounting-journal"
import { OpeningPanel } from "./accounting-opening"
import {
  NewPeriodSheet,
  PeriodSheet,
  PeriodsRegister,
} from "./accounting-periods"
import { ReportsPanel } from "./accounting-reports"
import {
  ACCOUNT_LAYOUT_STORAGE_KEY,
  ACCOUNTING_TABS_STORAGE_KEY,
  ACCOUNTING_VIEWS,
  DEFAULT_ACCOUNTING_TABS,
  PERIOD_LAYOUT_STORAGE_KEY,
  type AccountingSearch,
  type AccountingView,
} from "./accounting-views"

/**
 * Accounting on the register standard: one toolbar with view tabs for
 * reports, the chart of accounts, periods, the manual journal and opening
 * balances. Accounts and periods are registers whose rows open a record
 * sheet or, by the layout choice, its full page in place; the journal and
 * opening balances stay step-by-step tasks. While a task is saving, the
 * view tabs stay put so nothing half-posted is left behind.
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
  const requestedView: AccountingView =
    search.task === "new-period"
      ? "periods"
      : search.task === "new-account"
        ? "accounts"
        : (search.view ?? "reports")
  // While something saves, its view stays on screen even if a link (the
  // account menu's Open books) asks for another; the request waits.
  const [busyView, setBusyView] = useState<AccountingView | null>(null)
  // The open view's Download row; the view hands it up (see `onDownloadAction`).
  const [download, setDownload] = useState<WorkspaceToolbarMoreAction | null>(
    null
  )
  const view = busyView ?? requestedView
  const viewRef = useRef(view)
  useLayoutEffect(() => {
    viewRef.current = view
  })
  const tabs = useRegisterTabs(
    ACCOUNTING_TABS_STORAGE_KEY,
    ACCOUNTING_VIEWS,
    DEFAULT_ACCOUNTING_TABS
  )
  const accountLayout = useSheetLayout(ACCOUNT_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const periodLayout = useSheetLayout(PERIOD_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const accountPage = useInPlaceRecordPage(search.account)
  const periodPage = useInPlaceRecordPage(search.period)
  const [searchText, setSearchText] = useUrlSearchText(search.q ?? "", (q) =>
    onSearchChange({ q })
  )
  const busyRef = useRef(false)
  const updateBusy = useCallback((nextBusy: boolean) => {
    busyRef.current = nextBusy
    setBusyView(nextBusy ? viewRef.current : null)
  }, [])
  const busy = busyView !== null

  const openView = (next: AccountingView) => {
    if (busyRef.current || next === view) return
    setSearchText("")
    onSearchChange({
      view: next === "reports" ? undefined : next,
      q: undefined,
      account: undefined,
      period: undefined,
      task: undefined,
    })
  }
  const openAccount = (id: string) => {
    if (accountLayout.fullPage && onSearchPush) {
      accountPage.opened(id)
      onSearchPush({ account: id })
    } else onSearchChange({ account: id })
  }
  const openPeriod = (id: string) => {
    if (periodLayout.fullPage && onSearchPush) {
      periodPage.opened(id)
      onSearchPush({ period: id })
    } else onSearchChange({ period: id })
  }
  const closeAccount = () => onSearchChange({ account: undefined })
  const closePeriod = () => onSearchChange({ period: undefined })
  const clearSearch = () => {
    setSearchText("")
    onSearchChange({ q: undefined })
  }

  if (!user || !isBooksRole(user.role))
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <WorkspaceToolbar
          titleBand
          title="Accounting"
          titleIcon={Invoice01Icon}
        />
        <PermissionAlert action="view reports or post journals" />
      </div>
    )

  const accountOpen = view === "accounts" && Boolean(search.account)
  const periodOpen = view === "periods" && Boolean(search.period)
  const accountPageOpen = accountLayout.fullPage && accountOpen
  const periodPageOpen = periodLayout.fullPage && periodOpen
  const pageOpen = accountPageOpen || periodPageOpen

  const accountSheet =
    view === "accounts" ? (
      <AccountSheet
        accountId={search.account}
        onClose={closeAccount}
        sheetLayout={accountLayout}
        presentation={accountPageOpen ? "page" : "drawer"}
        onBack={() => accountPage.back(closeAccount)}
      />
    ) : null
  const periodSheet =
    view === "periods" ? (
      <PeriodSheet
        periodId={search.period}
        onClose={closePeriod}
        sheetLayout={periodLayout}
        presentation={periodPageOpen ? "page" : "drawer"}
        onBack={() => periodPage.back(closePeriod)}
        onBusyChange={updateBusy}
      />
    ) : null

  const registerSearch =
    view === "accounts" || view === "periods"
      ? {
          id: "accounting-search",
          label: view === "accounts" ? "Search accounts" : "Search periods",
          placeholder:
            view === "accounts"
              ? "Find code, name or purpose"
              : "Find period name",
          shortPlaceholder: "Search",
          value: searchText,
          onValueChange: setSearchText,
        }
      : undefined
  const primaryAction =
    view === "accounts"
      ? {
          label: "New account",
          shortLabel: "New",
          onClick: () => onSearchChange({ task: "new-account" }),
        }
      : view === "periods"
        ? {
            label: "Open books",
            shortLabel: "Open books",
            onClick: () => onSearchChange({ task: "new-period" }),
          }
        : null

  return (
    <>
      {accountPageOpen ? accountSheet : null}
      {periodPageOpen ? periodSheet : null}
      <Tabs
        hidden={pageOpen}
        value={view}
        onValueChange={(value) => openView(value as AccountingView)}
        className="min-w-0"
      >
        <>
          <WorkspaceToolbar
            title="Accounting"
            titleIcon={Invoice01Icon}
            viewRow
            view={
              <RegisterViewTabs
                label="Accounting views"
                views={ACCOUNTING_VIEWS}
                tabs={tabs.tabs}
                active={view}
                onOpen={openView}
                onAdd={tabs.add}
                onRemove={tabs.remove}
                locked={busy}
              />
            }
            search={registerSearch}
            moreLabel="More accounting actions"
            moreActions={download ? [download] : []}
            primaryAction={primaryAction}
          />

          <RegisterContent tableOnly>
            {view === "reports" ? (
              <ReportsPanel onDownloadAction={setDownload} />
            ) : null}
            {view === "accounts" ? (
              <AccountsRegister
                onDownloadAction={setDownload}
                search={searchText}
                selectedId={search.account}
                onOpen={openAccount}
                onClearSearch={clearSearch}
              />
            ) : null}
            {view === "periods" ? (
              <PeriodsRegister
                onDownloadAction={setDownload}
                search={searchText}
                selectedId={search.period}
                onOpen={openPeriod}
                onClearSearch={clearSearch}
              />
            ) : null}
            {view === "journal" ? (
              <JournalPanel onBusyChange={updateBusy} />
            ) : null}
            {view === "opening" ? (
              <OpeningPanel onBusyChange={updateBusy} />
            ) : null}
          </RegisterContent>

          {accountPageOpen ? null : accountSheet}
          {periodPageOpen ? null : periodSheet}
        </>
      </Tabs>
      {view === "accounts" ? (
        <NewAccountSheet
          open={search.task === "new-account"}
          onOpenChange={(next) =>
            onSearchChange(
              next
                ? { task: "new-account" }
                : { view: "accounts", task: undefined }
            )
          }
          onSaved={(account) =>
            onSearchChange({
              view: "accounts",
              task: undefined,
              account: account.id,
            })
          }
          onBusyChange={updateBusy}
        />
      ) : null}
      {view === "periods" ? (
        <NewPeriodSheet
          open={search.task === "new-period"}
          onOpenChange={(next) =>
            onSearchChange(
              next
                ? { task: "new-period" }
                : { view: "periods", task: undefined }
            )
          }
          onBusyChange={updateBusy}
        />
      ) : null}
    </>
  )
}

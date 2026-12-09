import { useMemo } from "react"
import { useQuery } from "@tanstack/react-query"
import { BookOpen01Icon } from "@hugeicons/core-free-icons"

import { DatabaseRegisterPage } from "@/components/database/database-register-page"
import {
  viewRules,
  type DatabaseView,
} from "@/components/database/database-model"
import { fetchAccounts } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { Account } from "@/lib/types"

import {
  ACCOUNT_VIEWS_STORAGE_KEY,
  DEFAULT_ACCOUNT_VIEWS,
  accountColumns,
  accountFace,
  accountFilters,
  accountGroups,
  accountInView,
  accountRowLabel,
  accountSearchText,
} from "./account-database"
import { AccountPeek } from "./account-peek"
import {
  ACCOUNT_LAYOUT_STORAGE_KEY,
  ACCOUNTING_PAGE,
  type AccountingSearch,
  type AccountingTitleBand,
} from "./accounting-views"

const accountId = (row: Account) => row.id
const accountInactive = (row: Account) => !row.is_active

function accountsEmptyWords({
  searched,
  view,
}: {
  searched: boolean
  view: DatabaseView
}) {
  // A view's own filters are the view's; Clear filters drops them too.
  const filtered =
    searched ||
    Object.keys(view.filters).length > 0 ||
    viewRules(view).length > 0
  return filtered
    ? {
        title: "No matching accounts",
        description: "Try a different search.",
        filtered,
      }
    : { title: "No accounts", filtered }
}

/**
 * The chart of accounts on the shared database page
 * (`DatabaseRegisterPage`): saved views (table and list) keep their
 * filters, rules, sorts and columns in this browser, and the shared engine
 * searches, filters and sorts the chart here, as it is loaded whole. A row opens the account
 * in the side peek (`account=<id>`) or, by the viewer's Layout choice, its
 * full page in place of the register. The API never changes a saved
 * account, so every cell only shows; New (`task=new-account`) opens New
 * account in the same peek, which becomes the account's page once saved.
 */
export function AccountsRegister({
  search,
  onSearchChange,
  onSearchPush,
  titleBand,
  onBusyChange,
}: {
  search: AccountingSearch
  /** Writes a change to the URL, replacing history. */
  onSearchChange: (patch: Partial<AccountingSearch>) => void
  /** The same change as a new history entry (the full page). */
  onSearchPush?: (patch: Partial<AccountingSearch>) => void
  /** Accounting's register switch, in the title band. */
  titleBand?: AccountingTitleBand
  /** New account is saving. */
  onBusyChange?: (busy: boolean) => void
}) {
  const accounts = useQuery({ queryKey: keys.accounts, queryFn: fetchAccounts })
  const columns = useMemo(() => accountColumns(), [])
  const filters = useMemo(() => accountFilters(), [])
  const groups = useMemo(() => accountGroups(), [])

  return (
    <DatabaseRegisterPage<Account, unknown, AccountingSearch>
      definition={{
        ...ACCOUNTING_PAGE,
        noun: ["account", "accounts"],
        label: () => "Chart of accounts",
        views: {
          storageKey: ACCOUNT_VIEWS_STORAGE_KEY,
          defaults: DEFAULT_ACCOUNT_VIEWS,
          firstGroup: "nature",
        },
        columns,
        filters,
        groups,
        layouts: ["table", "list"],
        rowId: accountId,
        rowLabel: accountRowLabel,
        face: accountFace,
        rowMuted: accountInactive,
        search: {
          label: "Search accounts",
          placeholder: "Find code, name or purpose",
        },
        source: {
          kind: "client",
          rows: accounts.data,
          status: accounts,
          match: accountInView,
          searchText: accountSearchText,
        },
        empty: {
          icon: BookOpen01Icon,
          words: accountsEmptyWords,
          // Clear filters drops the view's own filters as well.
          keepFilters: () => ({}),
        },
        loadError: {
          title: "Could not load accounts",
          recovery:
            "Accounts could not be loaded. Check the connection and try again.",
        },
      }}
      url={{
        search,
        onChange: onSearchChange,
        onPush: onSearchPush,
        pin: { view: "accounts" },
      }}
      record={{
        key: "account",
        layoutStorageKey: ACCOUNT_LAYOUT_STORAGE_KEY,
        fullPage: "in-place",
        render: (slot) => (
          <AccountPeek
            accountId={slot.id}
            onClose={slot.onClose}
            sheetLayout={slot.sheetLayout}
            presentation={slot.presentation}
            onBack={slot.onBack}
            ids={slot.ids}
            onSwitch={slot.onSwitch}
            adding={slot.adding}
            onAdded={slot.onAdded}
            onBusyChange={onBusyChange}
          />
        ),
      }}
      newRecord={{
        allowed: true,
        label: "New account",
        // The add form is the `task` the links name; closing or saving
        // clears it.
        key: "task",
        start: () =>
          onSearchChange({ task: "new-account", account: undefined }),
        saved: "Account saved.",
      }}
      titleBand={titleBand}
    />
  )
}

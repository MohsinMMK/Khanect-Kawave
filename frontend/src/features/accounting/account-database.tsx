import { HugeiconsIcon } from "@hugeicons/react"
import {
  BookOpen01Icon,
  Folder01Icon,
  HashtagIcon,
  Layers01Icon,
  LockIcon,
  TextIcon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
  DatabaseSelectCell,
  DatabaseTextCell,
} from "@/components/database/database-cells"
import type { DatabaseFace } from "@/components/database/database-layouts"
import {
  makeView,
  type DatabaseColumn,
  type DatabaseFilter,
  type DatabaseGroup,
  type DatabaseOption,
  type DatabaseView,
} from "@/components/database/database-model"
import { IconTile } from "@/components/icon-tile"
import type { Account } from "@/lib/types"

import { reportGroupLabel } from "./account-report-groups"

/*
 * The chart of accounts as a shared database (DESIGN.md "Database views"):
 * its columns, the Nature and Control filters and the views it starts with.
 * The API creates accounts and lists them but never changes one, so every
 * cell only shows. The chart is loaded whole, so the shared engine
 * searches, filters and sorts it in the browser by each column's type.
 */

export const ACCOUNT_VIEWS_STORAGE_KEY = "kawave.accounts.views.v1"

export const NATURES = [
  "asset",
  "liability",
  "equity",
  "revenue",
  "expense",
] as const

export function natureLabel(nature: string) {
  return nature.charAt(0).toUpperCase() + nature.slice(1)
}

export const NATURE_OPTIONS: readonly DatabaseOption[] = NATURES.map(
  (value) => ({ value, label: natureLabel(value) })
)

const CONTROL_OPTIONS: readonly DatabaseOption[] = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
]

const SAVED = "An account keeps its details once it is saved"
const NATURE_LOCKED = "An account's nature is set when it is created"

const SECONDARY_COLUMNS = ["reportGroup"]
const LIST_HIDDEN = [...SECONDARY_COLUMNS, "code", "nature"]
const BY_CODE = { column: "code", dir: "asc" } as const

export const DEFAULT_ACCOUNT_VIEWS: readonly DatabaseView[] = [
  makeView({
    id: "all",
    name: "All accounts",
    layout: "table",
    sort: BY_CODE,
    hidden: SECONDARY_COLUMNS,
  }),
  makeView({
    id: "control",
    name: "Control accounts",
    layout: "table",
    filters: { control: ["yes"] },
    sort: BY_CODE,
    hidden: SECONDARY_COLUMNS,
  }),
  makeView({
    id: "list",
    name: "List",
    layout: "list",
    sort: BY_CODE,
    hidden: LIST_HIDDEN,
  }),
]

export function accountFilters(): DatabaseFilter[] {
  return [
    {
      id: "nature",
      label: "Nature",
      icon: Layers01Icon,
      anyLabel: "Any nature",
      options: NATURE_OPTIONS,
      multiple: true,
    },
    {
      id: "control",
      label: "Control",
      icon: LockIcon,
      anyLabel: "Any",
      options: CONTROL_OPTIONS,
    },
  ]
}

export function accountGroups(): DatabaseGroup<Account>[] {
  return [
    {
      id: "nature",
      label: "Nature",
      icon: Layers01Icon,
      options: NATURE_OPTIONS,
      of: (row) => row.nature,
      locked: NATURE_LOCKED,
    },
  ]
}

function accountTile() {
  return (
    <IconTile size="xs">
      <HugeiconsIcon
        icon={BookOpen01Icon}
        aria-hidden="true"
        className="size-4"
      />
    </IconTile>
  )
}

function controlText(account: Account) {
  return account.is_control ? "Yes" : "No"
}

/** Every Accounts column; a saved account never changes in place. */
export function accountColumns(): DatabaseColumn<Account>[] {
  return [
    {
      id: "name",
      label: "Name",
      icon: BookOpen01Icon,
      width: 260,
      title: true,
      sortable: true,
      hint: SAVED,
      type: "text",
      value: (row) => row.name,
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {accountTile()}
          <DatabaseTextCell
            title
            value={row.name}
            label="Name"
            wrapped={wrapped}
          />
        </span>
      ),
    },
    {
      id: "code",
      label: "Code",
      icon: HashtagIcon,
      width: 120,
      sortable: true,
      hint: SAVED,
      type: "identifier",
      value: (row) => row.code,
      preview: (row) => <bdi dir="ltr">{row.code}</bdi>,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi dir="ltr">{row.code}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "nature",
      type: "select",
      options: NATURE_OPTIONS,
      filterValue: (row) => row.nature,
      label: "Nature",
      icon: Layers01Icon,
      width: 150,
      sortable: true,
      filter: "nature",
      group: "nature",
      hint: NATURE_LOCKED,
      value: (row) => natureLabel(row.nature),
      cell: (row, wrapped) => (
        <DatabaseSelectCell
          readOnly
          value={row.nature}
          label="Nature"
          options={NATURE_OPTIONS}
          wrapped={wrapped}
        />
      ),
    },
    {
      id: "purpose",
      label: "Purpose",
      icon: TextIcon,
      width: 280,
      sortable: true,
      hint: SAVED,
      type: "text",
      value: (row) => row.account_purpose,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi>{row.account_purpose}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "control",
      type: "select",
      options: CONTROL_OPTIONS,
      filterValue: (row) => (row.is_control ? "yes" : "no"),
      label: "Control",
      icon: LockIcon,
      width: 120,
      sortable: true,
      filter: "control",
      hint: "The system keeps control accounts from sales, purchases and payments",
      value: controlText,
      cell: (row, wrapped) => (
        <DatabaseSelectCell
          readOnly
          value={row.is_control ? "yes" : "no"}
          label="Control"
          options={CONTROL_OPTIONS}
          wrapped={wrapped}
        />
      ),
    },
    {
      id: "reportGroup",
      label: "Report group",
      icon: Folder01Icon,
      width: 200,
      sortable: true,
      hint: SAVED,
      type: "text",
      value: (row) => reportGroupLabel(row.report_group),
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {reportGroupLabel(row.report_group)}
        </DatabaseReadCell>
      ),
    },
  ]
}

/** How an account reads on a list row. */
export function accountFace(account: Account): DatabaseFace {
  return {
    title: account.name,
    leading: accountTile(),
    subtitle: (
      <>
        <bdi dir="ltr">{account.code}</bdi> · {natureLabel(account.nature)}
      </>
    ),
    muted: !account.is_active,
  }
}

/** The name screen readers give a row ("Select Sales, 4000"). */
export function accountRowLabel(account: Account) {
  return `${account.name}, ${account.code}`
}

/**
 * Whether an account passes the view's toolbar filters (Nature, Control):
 * the register's `match`. The shared engine then applies the view's typed
 * rules, the search and the sort.
 */
export function accountInView(account: Account, view: DatabaseView): boolean {
  const natures = view.filters.nature ?? []
  const chosen = view.filters.control?.[0]
  const control = chosen === "yes" ? true : chosen === "no" ? false : null
  return (
    (!natures.length || natures.includes(account.nature)) &&
    (control === null || control === account.is_control)
  )
}

/** What the search finds an account by: its code, name and purpose. */
export function accountSearchText(account: Account): string {
  return `${account.code} ${account.name} ${account.account_purpose}`
}

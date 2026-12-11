import { useQuery } from "@tanstack/react-query"
import {
  Calendar03Icon,
  CheckmarkCircle02Icon,
  ReceiptDollarIcon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
  DatabaseStatusCell,
} from "@/components/database/database-cells"
import {
  makeView,
  type DatabaseColumn,
} from "@/components/database/database-model"
import {
  DatabasePageTitle,
  DatabasePeek,
} from "@/components/database/database-page"
import { DatabaseRegisterPage } from "@/components/database/database-register-page"
import { databaseTone } from "@/components/database/database-status"
import type {
  DatabaseRecordSlot,
  DatabaseRegisterPlace,
} from "@/components/database/use-database-register-page"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import { RecordPage } from "@/components/record-page"
import { SheetLayoutMenu } from "@/components/record-sheet-parts"
import { DatabasePageBody } from "@/components/ui/database"
import { moneyColumn } from "@/features/money/money-database"
import { ZReportSection } from "@/features/money/z-report"
import { fetchCashSessions } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import { formatShop } from "@/lib/shop-time"
import { staffLabel } from "@/lib/staff-labels"
import type { CashSessionView } from "@/lib/types"

import type { TillSearch } from "./till-search"

type Session = CashSessionView

const VIEWS = {
  storageKey: "kawave.till.z-reports.views.v1",
  defaults: [
    makeView({
      id: "all",
      name: "All tills",
      layout: "table",
      sort: { column: "opened", dir: "desc" },
    }),
  ],
}

function timeColumn(
  id: string,
  label: string,
  at: (row: Session) => string | null,
  title = false
): DatabaseColumn<Session> {
  return {
    id,
    label,
    icon: Calendar03Icon,
    width: 200,
    title,
    type: "date",
    sortable: true,
    value: at,
    cell: (row) => <DatabaseReadCell>{formatShop(at(row))}</DatabaseReadCell>,
  }
}

const COLUMNS: DatabaseColumn<Session>[] = [
  timeColumn("opened", "Opened", (row) => row.opened_at, true),
  {
    id: "status",
    label: "Status",
    icon: CheckmarkCircle02Icon,
    width: 130,
    type: "status",
    options: [
      { value: "open", label: "Open", tone: databaseTone("success") },
      { value: "closed", label: "Closed", tone: databaseTone("muted") },
    ],
    sortable: true,
    value: (row) => row.status,
    cell: (row) => (
      <DatabaseReadCell>
        <DatabaseStatusCell tone={row.status === "open" ? "success" : "muted"}>
          {staffLabel(row.status)}
        </DatabaseStatusCell>
      </DatabaseReadCell>
    ),
  },
  timeColumn("closed", "Closed", (row) => row.closed_at),
  // Each till's own cash: a total across tills means nothing.
  ...(
    [
      ["start", "Start cash", (row) => row.opening_cash],
      ["expected", "Should be", (row) => row.expected_cash],
      ["counted", "Counted", (row) => row.counted_cash],
    ] as [string, string, (row: Session) => string | null][]
  ).map(([id, label, amount]) =>
    moneyColumn<Session>(id, label, amount, { noSum: true })
  ),
  moneyColumn<Session>(
    "difference",
    "Difference",
    (row) => row.variance_amount
  ),
]

const sessionId = (row: Session) => row.id
const sessionName = (row: Session) =>
  `${row.status === "open" ? "Open till" : "Till"}, ${formatShop(row.opened_at)}`

/**
 * Every till the person ran (books roles: every till of the shop), newest
 * first, each opening its Z report; an open one shows the shift so far.
 */
export function ZReportsRegister({
  place,
  search,
  onSearchChange,
}: {
  place: Omit<DatabaseRegisterPlace, "views">
  search: TillSearch
  onSearchChange: (patch: Partial<TillSearch>) => void
}) {
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  const sessions = useQuery({ queryKey: keys.cash, queryFn: fetchCashSessions })
  // Cashiers read only their own till's figures.
  const rows = sessions.data?.filter(
    (row) => books || row.opened_by_user_id === user?.id
  )
  return (
    <DatabaseRegisterPage<Session, unknown, TillSearch>
      definition={{
        title: place.title,
        icon: place.icon,
        moreLabel: "More till actions",
        noun: ["till", "tills"],
        label: () => "Z reports",
        views: VIEWS,
        columns: COLUMNS,
        rowId: sessionId,
        rowLabel: sessionName,
        face: (row) => ({
          title: formatShop(row.opened_at),
          subtitle: staffLabel(row.status),
        }),
        search: { label: "Search tills", placeholder: "Find a date" },
        source: {
          kind: "client",
          rows,
          status: sessions,
          searchText: (row) =>
            `${formatShop(row.opened_at)} ${formatShop(row.closed_at)}`,
        },
        empty: {
          icon: ReceiptDollarIcon,
          words: ({ searched, view }) => {
            const filtered =
              searched ||
              Object.values(view.filters).some((values) => values.length > 0)
            return filtered
              ? { title: "No matching tills", filtered }
              : {
                  title: "No Z reports yet",
                  description: "Closing a till saves its Z report here.",
                  filtered,
                }
          },
        },
        loadError: {
          title: "Could not load tills",
          recovery: "Check the connection and try again.",
        },
      }}
      url={{ search, onChange: onSearchChange, pin: { tab: "z-reports" } }}
      titleBand={place.titleBand}
      record={{
        key: "session",
        layoutStorageKey: "kawave.till.z-report.sheet-layout",
        fullPage: "in-place",
        render: (slot) => (
          <ZReportRecord
            slot={slot}
            row={rows?.find((row) => row.id === slot.id) ?? slot.row}
          />
        ),
      }}
    />
  )
}

function ZReportRecord({
  slot,
  row,
}: {
  slot: DatabaseRecordSlot<Session>
  row: Session | undefined
}) {
  const page = slot.presentation === "page"
  const exit = useDatabasePeekExit(Boolean(slot.id) && !page)
  const title = row ? sessionName(row) : "Till"
  const { layout, showMenu, setLayout } = slot.sheetLayout
  const menu = showMenu ? (
    <SheetLayoutMenu
      layout={page ? "page" : layout}
      onLayoutChange={setLayout}
    />
  ) : null
  const body = (
    <div className="flex min-w-0 flex-col gap-6">
      <DatabasePageTitle value={title} label="Till" />
      <ZReportSection sessionId={slot.id ?? null} />
    </div>
  )
  if (page)
    return (
      <RecordPage label="Z report" onBack={slot.onBack} headerActions={menu}>
        <DatabasePageBody>{body}</DatabasePageBody>
      </RecordPage>
    )
  if (!exit.shown || !slot.id) return null
  return (
    <DatabasePeek
      label={`${title}, Z report`}
      noun="till"
      ids={slot.ids}
      currentId={slot.id}
      onSwitch={slot.onSwitch}
      onClose={slot.onClose}
      closing={exit.closing}
      actions={menu}
    >
      {body}
    </DatabasePeek>
  )
}

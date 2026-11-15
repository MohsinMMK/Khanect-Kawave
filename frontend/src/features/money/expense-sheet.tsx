import { useMemo, useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  File01Icon,
  ReceiptDollarIcon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons"

import {
  DatabasePageTitle,
  DatabasePeek,
  DatabaseProperties,
} from "@/components/database/database-page"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import { useDatabaseViews } from "@/components/database/use-database-views"
import { IconTile } from "@/components/icon-tile"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { RecordPage, RecordPageTabs } from "@/components/record-page"
import {
  NotAdded,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import {
  ActionChipLabel,
  RecordActionChips,
} from "@/components/record-sheet-parts"
import {
  ACTION_CHIP_CLASS,
  ACTION_PICKER_WORDS,
  type SheetLayout,
  type SheetLayoutChoice,
} from "@/components/record-sheet-model"
import { DatabasePageBody } from "@/components/ui/database"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { fetchExpense, type ExpenseRegisterRow } from "@/lib/api-registers"
import { isNotFound } from "@/lib/http"
import { formatPostedOn } from "@/lib/posted-on"
import { businessQueryKey } from "@/lib/session-runtime"

import {
  DEFAULT_EXPENSE_VIEWS,
  EXPENSE_VIEWS_STORAGE_KEY,
  accountText,
  expenseColumns,
} from "./expense-database"
import { MoneyRecordMenu } from "./money-record-menu"
import { settlementText } from "./money-words"

type ExpenseAction = "document"

/** The header's one-tap actions, in chip and + Action picker order. */
const EXPENSE_ACTIONS: readonly {
  value: ExpenseAction
  label: string
  description: string
  icon: IconSvgElement
}[] = [
  {
    value: "document",
    label: "Document",
    description: "Open the saved expense document.",
    icon: File01Icon,
  },
]
const DEFAULT_EXPENSE_ACTIONS: readonly ExpenseAction[] = ["document"]
const ACTIONS_STORAGE_KEY = "kawave.expenses.sheet-actions"
export const EXPENSE_LAYOUT_STORAGE_KEY = "kawave.expenses.sheet-layout"

/**
 * One saved expense over the register (`expense=<id>`), in the shared
 * database peek (DESIGN.md "Database views"). The register row shows at
 * once; an expense opened from a link loads from its detail route. With
 * `presentation="page"` (the viewer chose Full page) the expense fills the
 * page in place of the register: its page on the left, how it was paid on
 * the right. A saved expense never changes here; its ⋯ menu opens its
 * document.
 */
export function ExpenseSheet({
  expenseId,
  row,
  onClose,
  sheetLayout,
  presentation = "drawer",
  onBack,
  ids,
  onSwitch,
}: {
  expenseId: string | undefined
  row: ExpenseRegisterRow | undefined
  onClose: () => void
  /** The viewer's Drawer or Full page choice, held by the register. */
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  /** The full page's Back; closes the expense when left out. */
  onBack?: () => void
  /** The rows the register's view shows, for previous and next. */
  ids?: readonly string[]
  onSwitch?: (expenseId: string) => void
}) {
  const page = presentation === "page"
  const rowShown = row && row.id === expenseId ? row : undefined
  const detail = useQuery({
    queryKey: businessQueryKey(["documents", "expense", expenseId ?? ""]),
    queryFn: ({ signal }) => fetchExpense(expenseId!, signal),
    // A closing peek keeps its last expense on screen without asking again.
    enabled: Boolean(expenseId) && !rowShown,
  })
  const shown: ExpenseRegisterRow | undefined = rowShown ?? detail.data
  const exit = useDatabasePeekExit(Boolean(expenseId) && !page)

  // An expense the shop does not have cannot appear by trying again.
  const loading =
    !shown && isNotFound(detail.error) ? (
      <ErrorAlert
        error={detail.error}
        title="Expense not found"
        recovery="This expense could not be found. Search for it in Cash & payments."
      />
    ) : (
      <QueryGate
        isPending={!shown && detail.isPending}
        error={shown ? null : detail.error}
        onRetry={() => void detail.refetch()}
        isRetrying={detail.isFetching}
        errorTitle="Could not load expense"
        recovery="This expense could not be loaded. Check the connection and try again."
      >
        {null}
      </QueryGate>
    )

  if (page)
    return (
      <RecordPage
        label="Expense"
        onBack={onBack ?? onClose}
        headerActions={
          shown ? (
            <ExpenseActionsMenu
              place="page"
              row={shown}
              layout="page"
              showLayout={sheetLayout.showMenu}
              onLayoutChange={sheetLayout.setLayout}
            />
          ) : undefined
        }
        aside={
          shown ? (
            <ExpenseSections key={shown.id} row={shown} layout="page" />
          ) : undefined
        }
      >
        <DatabasePageBody>
          {shown ? (
            <>
              {/* The page title names the expense; the heading is for
                  screen readers. */}
              <h1 className="sr-only">
                <bdi>{shown.doc_number}</bdi>
              </h1>
              <ExpensePeekPage key={shown.id} row={shown} chipRows />
            </>
          ) : (
            loading
          )}
        </DatabasePageBody>
      </RecordPage>
    )

  if (!exit.shown || !expenseId) return null
  return (
    <DatabasePeek
      label={`${shown?.doc_number ?? "Expense"}, expense page`}
      noun="expense"
      ids={ids}
      currentId={expenseId}
      onSwitch={onSwitch}
      onClose={onClose}
      closing={exit.closing}
      actions={
        shown ? (
          <ExpenseActionsMenu
            place="peek"
            row={shown}
            layout={sheetLayout.layout}
            showLayout={sheetLayout.showMenu}
            onLayoutChange={sheetLayout.setLayout}
          />
        ) : null
      }
    >
      {shown ? (
        <ExpensePeekPage
          key={shown.id}
          row={shown}
          sections={<ExpenseSections row={shown} layout="sheet" />}
        />
      ) : (
        loading
      )}
    </DatabasePeek>
  )
}

/**
 * The expense's page, like a Notion database page: its icon and number,
 * the one-tap action, the register's columns as properties, then the
 * sections. The side peek shows it whole; the full page shows it in its
 * left column and the sections on the right.
 */
function ExpensePeekPage({
  row,
  sections,
  chipRows = false,
}: {
  row: ExpenseRegisterRow
  /** Left out on the full page, which shows them beside the page. */
  sections?: ReactNode
  /** Two rows of chips (the full page's left column). */
  chipRows?: boolean
}) {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-4">
        {/* A saved expense's number is set when it is saved. */}
        <DatabasePageTitle
          leading={
            <IconTile size="hero">
              <HugeiconsIcon icon={ReceiptDollarIcon} aria-hidden="true" />
            </IconTile>
          }
          value={row.doc_number}
          label="Expense number"
        />
        <div className="ps-6">
          <RecordActionChips
            label="Expense actions"
            actions={EXPENSE_ACTIONS}
            defaults={DEFAULT_EXPENSE_ACTIONS}
            storageKey={ACTIONS_STORAGE_KEY}
            words={ACTION_PICKER_WORDS}
            rows={chipRows}
            chip={() => (
              <Link
                to="/documents/$documentId"
                params={{ documentId: row.id }}
                className={ACTION_CHIP_CLASS}
                aria-label="Open expense document"
              >
                <ActionChipLabel icon={File01Icon} label="Document" />
              </Link>
            )}
          />
        </div>
        <ExpenseProperties row={row} />
      </div>
      {sections}
    </div>
  )
}

/**
 * The Expenses register's columns as the page's properties, in the open
 * view's order and names: hiding, renaming or moving one here changes the
 * table too. Every value only shows.
 */
function ExpenseProperties({ row }: { row: ExpenseRegisterRow }) {
  const views = useDatabaseViews(
    EXPENSE_VIEWS_STORAGE_KEY,
    DEFAULT_EXPENSE_VIEWS,
    "status"
  )
  const columns = useMemo(() => expenseColumns(), [])
  return (
    <DatabaseProperties
      row={row}
      columns={columns}
      views={views}
      label="Expense properties"
      idPrefix={`expense-${row.id}`}
    />
  )
}

function ExpenseActionsMenu({
  row,
  layout,
  showLayout,
  onLayoutChange,
  place,
}: {
  row: ExpenseRegisterRow
  layout: SheetLayout
  showLayout: boolean
  onLayoutChange: (layout: SheetLayout) => void
  place: "peek" | "page"
}) {
  return (
    <MoneyRecordMenu
      label={`More for ${row.doc_number}`}
      href={`/money?view=expenses&expense=${encodeURIComponent(row.id)}`}
      day={row.transaction_date}
      layout={layout}
      showLayout={showLayout}
      onLayoutChange={onLayoutChange}
      place={place}
    >
      <DropdownMenuItem
        render={
          <Link to="/documents/$documentId" params={{ documentId: row.id }} />
        }
      >
        <HugeiconsIcon icon={File01Icon} aria-hidden="true" />
        Open expense document
      </DropdownMenuItem>
    </MoneyRecordMenu>
  )
}

/**
 * The expense's section tabs: the account it was booked to, how it was paid
 * and who saved it. The full page shows them beside its page.
 */
function ExpenseSections({
  row,
  layout,
}: {
  row: ExpenseRegisterRow
  layout: "sheet" | "page"
}) {
  const [section, setSection] = useState("payment")
  const list = (
    <TabsList variant="scroll" aria-label="Expense sections">
      <TabsTrigger value="payment">
        <HugeiconsIcon icon={Wallet01Icon} aria-hidden="true" />
        Payment
      </TabsTrigger>
    </TabsList>
  )
  return (
    <Tabs value={section} onValueChange={setSection} className="min-w-0">
      <RecordPageTabs layout={layout} list={list}>
        <TabsContent
          value="payment"
          className={layout === "page" ? "mt-0" : "mt-2"}
        >
          <RecordSections>
            <ExpensePayment row={row} />
          </RecordSections>
        </TabsContent>
      </RecordPageTabs>
    </Tabs>
  )
}

/** The account the expense was booked to, how it was paid and by whom. */
function ExpensePayment({ row }: { row: ExpenseRegisterRow }) {
  return (
    <RecordSection title="Payment">
      <RecordRow label="Account">
        {accountText(row) || <NotAdded>Unavailable</NotAdded>}
      </RecordRow>
      <RecordRow label="Paid by">
        {row.settlements.length ? (
          row.settlements.map(settlementText).join("\n")
        ) : (
          <NotAdded>Nothing paid</NotAdded>
        )}
      </RecordRow>
      <RecordRow label="Saved by">
        {[row.staff_name, formatPostedOn(row.posted_at)]
          .filter((part) => part && part !== "—")
          .join(" · ") || <NotAdded>Unavailable</NotAdded>}
      </RecordRow>
    </RecordSection>
  )
}

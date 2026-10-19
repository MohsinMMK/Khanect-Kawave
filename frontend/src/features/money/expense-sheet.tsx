import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  BookOpen01Icon,
  Calendar03Icon,
  CheckmarkCircle02Icon,
  File01Icon,
  Money03Icon,
  Note01Icon,
  ReceiptDollarIcon,
  Tag01Icon,
  UserCircleIcon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons"

import { FormSheet } from "@/components/form-sheet"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import {
  NotAdded,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import {
  RecordPage,
  RecordPageDetails,
  RecordPageIdentity,
  RecordPageSection,
} from "@/components/record-page"
import {
  ActionChipLabel,
  RecordActionChips,
  SheetLayoutMenu,
  SheetMoreMenu,
} from "@/components/record-sheet-parts"
import {
  ACTION_CHIP_CLASS,
  ACTION_PICKER_WORDS,
  type SheetLayoutChoice,
} from "@/components/record-sheet-model"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { formatBusinessDate } from "@/features/invoices/invoice-register"
import { fetchExpense, type ExpenseRegisterRow } from "@/lib/api-registers"
import { formatPostedOn } from "@/lib/posted-on"
import { businessQueryKey } from "@/lib/session-runtime"
import { settlementText } from "./register-state"
import { RecordStatusDot } from "./register-parts"
import { accountText } from "./expense-register"

type ExpenseAction = "document"

const EXPENSE_ACTIONS: readonly RegisterViewDefinition<ExpenseAction>[] = [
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
 * One saved expense over the register (`expense=<id>`). The register row
 * shows at once; an expense opened from a link loads from its detail route.
 * With `presentation="page"` (the viewer chose Full page) the expense fills
 * the page in place of the register: chips and details on the left, how it
 * was paid on the right.
 */
export function ExpenseSheet({
  expenseId,
  row,
  onClose,
  sheetLayout,
  presentation = "drawer",
  onBack,
}: {
  expenseId: string | undefined
  row: ExpenseRegisterRow | undefined
  onClose: () => void
  /** The viewer's Drawer or Full page choice, held by the register. */
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  /** The full page's Back; closes the expense when left out. */
  onBack?: () => void
}) {
  const detail = useQuery({
    queryKey: businessQueryKey(["documents", "expense", expenseId ?? ""]),
    queryFn: ({ signal }) => fetchExpense(expenseId!, signal),
    enabled: Boolean(expenseId) && !row,
  })
  const current = expenseId ? (row ?? detail.data) : undefined
  // A closing sheet keeps what it showed until it has slid away.
  const [shown, setShown] = useState(current)
  if (current && current !== shown) setShown(current)
  const view = current ?? shown
  const page = presentation === "page"
  const title = view ? `Expense ${view.doc_number}` : "Expense"
  const chips = (rows: boolean) =>
    view ? (
      <RecordActionChips
        label="Expense actions"
        actions={EXPENSE_ACTIONS}
        defaults={DEFAULT_EXPENSE_ACTIONS}
        storageKey={ACTIONS_STORAGE_KEY}
        words={ACTION_PICKER_WORDS}
        rows={rows}
        chip={() => (
          <Link
            to="/documents/$documentId"
            params={{ documentId: view.id }}
            className={ACTION_CHIP_CLASS}
            aria-label="Open expense document"
          >
            <ActionChipLabel icon={File01Icon} label="Document" />
          </Link>
        )}
      />
    ) : undefined
  const headerActions = view ? (
    <>
      {sheetLayout.showMenu ? (
        <SheetLayoutMenu
          layout={page ? "page" : "drawer"}
          onLayoutChange={sheetLayout.setLayout}
        />
      ) : null}
      <SheetMoreMenu label="More expense actions">
        <DropdownMenuGroup>
          <DropdownMenuItem
            render={
              <Link
                to="/documents/$documentId"
                params={{ documentId: view.id }}
              />
            }
          >
            <HugeiconsIcon icon={File01Icon} aria-hidden="true" />
            Open expense document
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </SheetMoreMenu>
    </>
  ) : null
  const loading = (
    <QueryGate
      isPending={detail.isPending}
      error={detail.error}
      onRetry={() => void detail.refetch()}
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
        headerActions={headerActions}
        aside={
          view ? (
            <RecordPageSection icon={Wallet01Icon} label="Payment">
              <RecordSections>
                <ExpensePayment row={view} headed={false} />
              </RecordSections>
            </RecordPageSection>
          ) : undefined
        }
      >
        {view ? (
          <>
            <RecordPageIdentity
              leading={
                <IconTile size="hero">
                  <HugeiconsIcon icon={ReceiptDollarIcon} aria-hidden="true" />
                </IconTile>
              }
              title={title}
              description={view.category_name ?? "Expense"}
            >
              {chips(true)}
            </RecordPageIdentity>
            <RecordPageDetails>
              <RecordSections>
                <ExpenseSummary row={view} />
              </RecordSections>
            </RecordPageDetails>
          </>
        ) : (
          <div className="px-4 py-6 sm:px-6">{loading}</div>
        )}
      </RecordPage>
    )

  return (
    <FormSheet
      open={Boolean(expenseId)}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={title}
      headerLayout="record"
      titleLeading={
        <IconTile size="sm" className="size-8">
          <HugeiconsIcon
            icon={ReceiptDollarIcon}
            aria-hidden="true"
            className="size-5"
          />
        </IconTile>
      }
      description={view ? (view.category_name ?? "Expense") : undefined}
      headerRow={chips(false)}
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      headerActions={headerActions}
      footer={null}
    >
      {view ? (
        <RecordSections>
          <ExpenseSummary row={view} />
          <ExpensePayment row={view} />
        </RecordSections>
      ) : (
        loading
      )}
    </FormSheet>
  )
}

function ExpenseSummary({ row }: { row: ExpenseRegisterRow }) {
  return (
    <RecordSection title="Details">
      <RecordRow icon={Calendar03Icon} label="Date">
        {formatBusinessDate(row.transaction_date)}
      </RecordRow>
      <RecordRow icon={Tag01Icon} label="Category">
        {row.category_name ? <bdi>{row.category_name}</bdi> : <NotAdded />}
      </RecordRow>
      <RecordRow icon={Money03Icon} label="Amount">
        <MoneyText value={row.amount} />
      </RecordRow>
      <RecordRow icon={Note01Icon} label="Note">
        {row.memo.trim() ? row.memo : <NotAdded />}
      </RecordRow>
      <RecordRow icon={UserCircleIcon} label="Saved by">
        {[row.staff_name, formatPostedOn(row.posted_at)]
          .filter((part) => part && part !== "—")
          .join(" · ") || <NotAdded>Unavailable</NotAdded>}
      </RecordRow>
      <RecordRow icon={CheckmarkCircle02Icon} label="Status">
        <RecordStatusDot status={row.status} />
      </RecordRow>
    </RecordSection>
  )
}

/**
 * The account the expense was booked to and how it was paid. The full
 * page's "Payment" tab already names it, so there the rows go without their
 * own heading.
 */
function ExpensePayment({
  row,
  headed = true,
}: {
  row: ExpenseRegisterRow
  headed?: boolean
}) {
  const rows = (
    <>
      <RecordRow icon={BookOpen01Icon} label="Account">
        {accountText(row) || <NotAdded>Unavailable</NotAdded>}
      </RecordRow>
      <RecordRow icon={Wallet01Icon} label="Paid by">
        {row.settlements.length ? (
          row.settlements.map(settlementText).join("\n")
        ) : (
          <NotAdded>Nothing paid</NotAdded>
        )}
      </RecordRow>
    </>
  )
  return headed ? (
    <RecordSection title="Payment">{rows}</RecordSection>
  ) : (
    <dl className="@container text-sm">{rows}</dl>
  )
}

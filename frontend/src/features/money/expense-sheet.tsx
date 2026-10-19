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
  ActionChipLabel,
  RecordActionChips,
  SheetMoreMenu,
} from "@/components/record-sheet-parts"
import {
  ACTION_CHIP_CLASS,
  ACTION_PICKER_WORDS,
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

/**
 * One saved expense over the register (`expense=<id>`). The register row
 * shows at once; an expense opened from a link loads from its detail route.
 */
export function ExpenseSheet({
  expenseId,
  row,
  onClose,
}: {
  expenseId: string | undefined
  row: ExpenseRegisterRow | undefined
  onClose: () => void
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
  return (
    <FormSheet
      open={Boolean(expenseId)}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={view ? `Expense ${view.doc_number}` : "Expense"}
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
      description={view?.category_name ?? "Expense"}
      headerRow={
        view ? (
          <RecordActionChips
            label="Expense actions"
            actions={EXPENSE_ACTIONS}
            defaults={DEFAULT_EXPENSE_ACTIONS}
            storageKey={ACTIONS_STORAGE_KEY}
            words={ACTION_PICKER_WORDS}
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
      }
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      headerActions={
        view ? (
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
        ) : null
      }
      footer={null}
    >
      {view ? (
        <RecordSections>
          <RecordSection title="Details">
            <RecordRow icon={Calendar03Icon} label="Date">
              {formatBusinessDate(view.transaction_date)}
            </RecordRow>
            <RecordRow icon={Tag01Icon} label="Category">
              {view.category_name ? (
                <bdi>{view.category_name}</bdi>
              ) : (
                <NotAdded />
              )}
            </RecordRow>
            <RecordRow icon={BookOpen01Icon} label="Account">
              {accountText(view) || <NotAdded>Unavailable</NotAdded>}
            </RecordRow>
            <RecordRow icon={Money03Icon} label="Amount">
              <MoneyText value={view.amount} />
            </RecordRow>
            <RecordRow icon={Wallet01Icon} label="Paid by">
              {view.settlements.length ? (
                view.settlements.map(settlementText).join("\n")
              ) : (
                <NotAdded>Nothing paid</NotAdded>
              )}
            </RecordRow>
            <RecordRow icon={Note01Icon} label="Note">
              {view.memo.trim() ? view.memo : <NotAdded />}
            </RecordRow>
            <RecordRow icon={UserCircleIcon} label="Saved by">
              {[view.staff_name, formatPostedOn(view.posted_at)]
                .filter((part) => part && part !== "—")
                .join(" · ") || <NotAdded>Unavailable</NotAdded>}
            </RecordRow>
            <RecordRow icon={CheckmarkCircle02Icon} label="Status">
              <RecordStatusDot status={view.status} />
            </RecordRow>
          </RecordSection>
        </RecordSections>
      ) : (
        <QueryGate
          isPending={detail.isPending}
          error={detail.error}
          onRetry={() => void detail.refetch()}
          recovery="This expense could not be loaded. Check the connection and try again."
        >
          {null}
        </QueryGate>
      )}
    </FormSheet>
  )
}

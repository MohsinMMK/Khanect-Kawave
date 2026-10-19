import {
  useContext,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react"
import {
  ArrowUpDownIcon,
  BankIcon,
  Cancel01Icon,
  CashierIcon,
  CheckmarkCircle02Icon,
  Coins01Icon,
  CreditCardIcon,
  Money01Icon,
  MoreHorizontalIcon,
  Note01Icon,
  PencilEdit02Icon,
  Tag01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { toast } from "sonner"

import { AccountField } from "@/components/account-field"
import { errorMessage } from "@/components/form-utils"
import { useRetainedPostingGuard } from "@/components/command-palette/retained-posting-guard"
import { MoneyText } from "@/components/money-text"
import { PostingDateRows } from "@/components/posting-date-row"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import {
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { RecordsTable } from "@/components/records-table"
import { StatusDot, TextCell } from "@/components/register-cells"
import type { StatusTone } from "@/lib/status-tones"
import { SettlementFields } from "@/components/settlement-fields"
import { SectionTitle } from "@/components/workspace-heading"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { RecordPanel } from "@/components/ui/record-panel"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  closeCashSession,
  createExpenseCategory,
  fetchCashReconciliation,
  fetchCashSessions,
  fetchDueQueue,
  fetchExpenseCategories,
  fetchOpenPeriods,
  moveCash,
  openCashSession,
  postAdvance,
  postAdvanceRefund,
  postCardSettlement,
  postDeposit,
  postDepositRefund,
  postExpense,
  postPayment,
  postReceipt,
  updateExpenseCategory,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { isDefiniteRejection } from "@/lib/http"
import { useIdempotencyKey } from "@/lib/idempotency"
import { addMoney, formatQar, parseStaffMoney, subMoney } from "@/lib/money"
import { can } from "@/lib/permissions"
import {
  GENERIC_FAILURE_MESSAGE,
  UNCERTAIN_OUTCOME_MESSAGE,
} from "@/lib/plain-messages"
import { formatQatar, formatBusinessDate } from "@/lib/qatar"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import { staffLabel } from "@/lib/staff-labels"
import { sessionRuntime } from "@/lib/session-runtime"
import {
  buildSettlements,
  EMPTY_SETTLEMENT,
  settlementEntered,
  hasValidSettlements,
  settlementsDraftTotal,
  type SettlementDraft,
} from "@/lib/settlement"
import { fetchTransactionDateReadiness } from "@/lib/transaction-date-api"
import type {
  DailyReconciliation,
  ExpenseCategory,
  OpenPeriod,
} from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { useDefaultPeriod } from "@/lib/use-default-period"
import { useTransactionDate } from "@/lib/use-transaction-date"
import { NewSaleContext } from "@/features/sell/use-new-sale"

import {
  closedTillSummary,
  differenceKind,
  nonnegativeMoney,
  noteCountsInvalid,
  noteTotal,
  plainAvailability,
  plainDirection,
  plainMethod,
} from "./cash-shift"
import { CashShiftSuccess, CloseTillBody } from "./cash-shift-flow"
import {
  MoneyForm,
  type MoneyFormPayload,
  type MoneyFormProps,
} from "./money-form"
import {
  initialActionFor,
  MONEY_ACTIONS,
  type MoneyActionId,
  type MoneyCompletion,
  type MoneyTask,
} from "./money-model"
import { RecordAddFooter, RecordAddSheet } from "@/components/record-add-sheet"

const EXPENSE_ACCOUNT_GROUPS = ["operating_expense", "operating_expenses"]

/** The due queue's status as a dot and a word. */
const DUE_STATUS: Record<
  "overdue" | "due_today" | "upcoming" | "unavailable",
  { label: string; tone: StatusTone }
> = {
  overdue: { label: "Overdue", tone: "destructive" },
  due_today: { label: "Due today", tone: "warning" },
  upcoming: { label: "Upcoming", tone: "muted" },
  unavailable: { label: "Unavailable", tone: "muted" },
}

type TillCommand =
  | { action: "move"; sessionId: string; body: Parameters<typeof moveCash>[1] }
  | {
      action: "close"
      sessionId: string
      body: Parameters<typeof closeCashSession>[1]
    }

/** A saved record the page can show in its register. */
export type MoneySaved = { kind: "payment" | "expense"; id: string }

/**
 * One money task in one record sheet: payments (through `MoneyForm`), the
 * till, cash in or out, expenses, card payouts, due payments and expense
 * categories. Each task has one save in the footer; there are no steps.
 * Every till, expense and card command keeps its frozen payload and key
 * until the outcome is known, so a retry never saves twice.
 */
export function MoneyWorkspace({
  initialTab,
  initialPartyId,
  open: openProp,
  onTaskClosed,
  onCloseComplete,
  onSaved,
  onTaskChange,
}: {
  initialTab?: MoneyTask
  initialPartyId?: string
  /** The page controls the sheet; on its own the task opens at once. */
  open?: boolean
  /** The person closed the task, or it finished. */
  onTaskClosed?: () => void
  /** The sheet finished closing. */
  onCloseComplete?: () => void
  /** A payment or expense saved; the page shows it in its register. */
  onSaved?: (saved: MoneySaved) => void
  /** Another task opens from this one (Go to till); the page keeps the URL. */
  onTaskChange?: (task: MoneyActionId) => void
} = {}) {
  const businessAction = useBusinessAction()
  const newSale = useContext(NewSaleContext)

  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  const queryClient = useQueryClient()
  const [localOpen, setLocalOpen] = useState(true)
  const open = openProp ?? localOpen
  const [selectedActionId, setSelectedActionId] =
    useState<MoneyActionId | null>(initialActionFor(initialTab))
  // The task whose save was tried: its field messages show from then on.
  const [submittedAction, setSubmittedAction] = useState<MoneyActionId | null>(
    null
  )
  const showErrors =
    submittedAction !== null && submittedAction === selectedActionId
  const [completion, setCompletion] = useState<MoneyCompletion | null>(null)
  const sessions = useQuery({ queryKey: keys.cash, queryFn: fetchCashSessions })
  const [selectedSessionId, setSelectedSessionId] = useState("")
  const [hasSelectedSession, setHasSelectedSession] = useState(false)
  const openSessions = (sessions.data ?? []).filter(
    (session) => session.status === "open"
  )
  const onlyOpenSessionId = openSessions.length === 1 ? openSessions[0].id : ""
  // Remember a verified singleton before committing this workspace. The empty
  // identity guard makes this a one-time state adjustment, not a derived
  // fallback that could retarget an existing selection after list changes.
  if (
    sessions.isSuccess &&
    !sessions.isFetching &&
    onlyOpenSessionId &&
    !selectedSessionId &&
    !hasSelectedSession
  ) {
    setSelectedSessionId(onlyOpenSessionId)
    setHasSelectedSession(true)
  }
  // Failed or pending reads never authorize changing the selected identity.
  const openSession = openSessions.find(
    (session) => session.id === selectedSessionId
  )
  const selectedSessionVerified =
    sessions.isSuccess && !sessions.isFetching && Boolean(openSession)
  const canManageSelectedSession =
    books || openSession?.opened_by_user_id === user?.id
  const reconciliation = useQuery({
    queryKey: keys.cashReconciliation(selectedSessionId || "none"),
    queryFn: () => fetchCashReconciliation(selectedSessionId),
    enabled: selectedSessionVerified && canManageSelectedSession,
  })
  const categories = useQuery({
    queryKey: keys.expenseCategories,
    queryFn: () => fetchExpenseCategories(true),
    enabled: books,
  })
  const [dueKind, setDueKind] = useState<"receivable" | "payable">("receivable")
  const dues = useQuery({
    queryKey: keys.dueQueue(dueKind),
    queryFn: () => fetchDueQueue(dueKind),
    enabled:
      selectedActionId === "due-queue" && (dueKind === "receivable" || books),
  })
  const [opening, setOpening] = useState("0.00")
  const [moveKind, setMoveKind] = useState("in")
  const [moveAmount, setMoveAmount] = useState("")
  const [moveReason, setMoveReason] = useState("")
  const [movePeriod, setMovePeriod] = useState("")
  const [counted, setCounted] = useState("")
  const [noteCounts, setNoteCounts] = useState<Record<string, string>>({})
  const [closePeriod, setClosePeriod] = useState("")
  const [expenseAmount, setExpenseAmount] = useState("")
  const [expensePeriod, setExpensePeriod] = useState("")
  const [expenseSettle, setExpenseSettle] =
    useState<SettlementDraft>(EMPTY_SETTLEMENT)
  const [cardClear, setCardClear] = useState("")
  const [cardFee, setCardFee] = useState("0.00")
  const [cardBank, setCardBank] = useState("")
  const [cardRef, setCardRef] = useState("")
  const [cardPeriod, setCardPeriod] = useState("")
  const [expenseAccount, setExpenseAccount] = useState("")
  const [expenseCategory, setExpenseCategory] = useState("")
  const [expenseMemo, setExpenseMemo] = useState("")
  const [categoryEditId, setCategoryEditId] = useState<string | null>(null)
  // The edited category as it was when the edit began, so a refetch or a
  // failed list load never turns an untouched edit into a change.
  const [categoryEditFrom, setCategoryEditFrom] = useState<{
    name: string
    accountId: string
  } | null>(null)
  const [categoryName, setCategoryName] = useState("")
  const [categoryAccount, setCategoryAccount] = useState("")
  const [categoryPending, setCategoryPending] = useState(false)
  // A definite rejection: the sheet says "Not saved" and keeps the draft.
  const [expenseError, setExpenseError] = useState<string | null>(null)
  const [cardError, setCardError] = useState<string | null>(null)
  const [categoryError, setCategoryError] = useState<string | null>(null)
  const [categoryToDeactivate, setCategoryToDeactivate] =
    useState<ExpenseCategory | null>(null)
  const moveKey = useIdempotencyKey("cm")
  const closeKey = useIdempotencyKey("cc")
  const expenseKey = useIdempotencyKey("ex")
  const cardKey = useIdempotencyKey("cs")
  const [movePending, setMovePending] = useState(false)
  const [closePending, setClosePending] = useState(false)
  const lifecyclePendingRef = useRef(false)
  const lifecycleEpoch = useRef(sessionRuntime.getSnapshot().epoch)
  const attemptedTillCommand = useRef<TillCommand | null>(null)
  const [lifecycleLocked, setLifecycleLocked] = useState(false)
  const sharedOpenSession =
    user?.role === "cashier" && !lifecycleLocked
      ? openSessions.find((session) => session.opened_by_user_id !== user.id)
      : undefined
  const visibleCashSessions = sharedOpenSession
    ? (sessions.data ?? []).filter(
        (session) =>
          session.opened_by_user_id === user?.id && session.status === "closed"
      )
    : (sessions.data ?? [])
  const [lifecycleError, setLifecycleError] = useState<string | null>(null)
  const lifecycleGuarded = () =>
    lifecyclePendingRef.current || Boolean(attemptedTillCommand.current)
  const selectedSessionRemoved =
    Boolean(selectedSessionId) &&
    sessions.isSuccess &&
    !sessions.isFetching &&
    !openSession
  useEffect(() => {
    if (
      selectedSessionRemoved &&
      !lifecycleLocked &&
      !movePending &&
      !closePending &&
      !lifecyclePendingRef.current &&
      !attemptedTillCommand.current &&
      sessionRuntime.getSnapshot().epoch === lifecycleEpoch.current
    ) {
      // An authoritative removal clears A without choosing a remaining till B.
      setSelectedSessionId("")
    }
  }, [selectedSessionRemoved, lifecycleLocked, movePending, closePending])
  // Till, expense and card tasks use today's Qatar business date: preselect
  // the only open period that contains it; the row shows when it can't.
  const periodTaskOpen =
    selectedActionId === "cash-movement" ||
    selectedActionId === "cash-shift" ||
    selectedActionId === "expense" ||
    selectedActionId === "card-settlement"
  const tillPeriods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
    enabled: periodTaskOpen,
  })
  const tillBusinessDate = useQuery({
    queryKey: keys.transactionDate,
    queryFn: fetchTransactionDateReadiness,
    enabled: periodTaskOpen,
  })
  // These tasks post on today's date: no date rules, so the row reads Today.
  const todayOnly = useTransactionDate("", {})
  const {
    markTouched: markMovePeriodTouched,
    reset: resetMovePeriodDefault,
    isDefault: movePeriodIsDefault,
  } = useDefaultPeriod({
    periods: tillPeriods.data,
    effectiveDate: tillBusinessDate.data?.today,
    value: movePeriod,
    onChange: setMovePeriod,
    locked:
      selectedActionId !== "cash-movement" || lifecycleLocked || movePending,
  })
  const {
    markTouched: markClosePeriodTouched,
    reset: resetClosePeriodDefault,
    isDefault: closePeriodIsDefault,
  } = useDefaultPeriod({
    periods: tillPeriods.data,
    effectiveDate: tillBusinessDate.data?.today,
    value: closePeriod,
    onChange: setClosePeriod,
    locked:
      selectedActionId !== "cash-shift" || lifecycleLocked || closePending,
  })
  const validOpening = nonnegativeMoney(opening)
  const validMoveAmount = parseStaffMoney(moveAmount.trim())
  const trimmedMoveReason = moveReason.trim()
  const validCountedCash = nonnegativeMoney(counted)
  const countedValid = Boolean(validCountedCash)
  const noteInvalid = noteCountsInvalid(noteCounts)
  const expectedCash = reconciliation.data?.expected_cash
  let countedDifference: string | null = null
  if (validCountedCash && expectedCash) {
    try {
      countedDifference = subMoney(validCountedCash, expectedCash)
    } catch {
      countedDifference = null
    }
  }
  const reviewReady =
    countedValid &&
    selectedSessionVerified &&
    Boolean(closePeriod) &&
    Boolean(expectedCash) &&
    Boolean(countedDifference)
  const reviewHint = !selectedSessionVerified
    ? "Choose the open till first."
    : reconciliation.isPending
      ? "Loading the cash that should be in the till."
      : !expectedCash || !countedDifference
        ? "Could not load the cash that should be in the till."
        : !closePeriod
          ? "Choose an open accounting period."
          : undefined
  const showTillHistory = sessions.isError
    ? !sharedOpenSession
    : selectedActionId === "cash-shift" &&
      (!sharedOpenSession || sessions.isSuccess) &&
      (!sessions.isSuccess || visibleCashSessions.length > 0)
  const canMove =
    selectedSessionVerified &&
    Boolean(movePeriod) &&
    Boolean(validMoveAmount) &&
    validMoveAmount !== "0.00" &&
    !validMoveAmount?.startsWith("-")
  const canClose =
    selectedSessionVerified && Boolean(closePeriod) && countedValid
  // The close also waits for the expected cash, so the difference is seen.
  const closeBlocked =
    closePending ||
    (!lifecycleLocked && (!canClose || !reviewReady || noteInvalid))
  const moveBlocked = movePending || (!lifecycleLocked && !canMove)

  const finishTask = () => {
    setLocalOpen(false)
    onTaskClosed?.()
  }

  const postTillCommand = async (action: TillCommand["action"]) => {
    if (
      lifecyclePendingRef.current ||
      sessionRuntime.getSnapshot().epoch !== lifecycleEpoch.current
    )
      return
    const previousCommand = attemptedTillCommand.current
    if (previousCommand && previousCommand.action !== action) return
    if (!previousCommand && !(action === "move" ? canMove : canClose)) return
    const command: TillCommand =
      previousCommand ??
      (action === "move"
        ? {
            action,
            sessionId: selectedSessionId,
            body: {
              idempotency_key: moveKey.key,
              period_id: movePeriod,
              kind: moveKind,
              amount: validMoveAmount!,
              ...(trimmedMoveReason ? { memo: trimmedMoveReason } : {}),
            },
          }
        : {
            action,
            sessionId: selectedSessionId,
            body: {
              idempotency_key: closeKey.key,
              period_id: closePeriod,
              counted_cash: validCountedCash!,
            },
          })
    Object.freeze(command.body)
    Object.freeze(command)
    const dispatchEpoch = lifecycleEpoch.current
    lifecyclePendingRef.current = true
    attemptedTillCommand.current = command
    setLifecycleLocked(true)
    setLifecycleError(null)
    if (action === "move") setMovePending(true)
    else setClosePending(true)
    let dispatched = false
    let succeeded = false
    try {
      const result = await businessAction(() => {
        dispatched = true
        return command.action === "move"
          ? moveCash(command.sessionId, command.body)
          : closeCashSession(command.sessionId, command.body)
      })
      if (sessionRuntime.getSnapshot().epoch !== dispatchEpoch) return
      const closedSummary =
        command.action === "close"
          ? closedTillSummary(result, command.sessionId)
          : null
      if (
        command.action === "move"
          ? !result?.id || !("doc_number" in result && result.doc_number)
          : !closedSummary
      )
        throw new Error(UNCERTAIN_OUTCOME_MESSAGE)
      succeeded = true
      attemptedTillCommand.current = null
      setLifecycleLocked(false)
      setSubmittedAction(null)
      if (command.action === "move") {
        moveKey.rotate()
        setMoveKind("in")
        setMoveAmount("")
        setMoveReason("")
        setMovePeriod("")
        resetMovePeriodDefault()
        toast.success("Cash in or out saved.")
        finishTask()
      } else if (closedSummary) {
        closeKey.rotate()
        setCounted("")
        setClosePeriod("")
        resetClosePeriodDefault()
        setNoteCounts({})
        setCompletion({
          actionId: "cash-shift",
          title: "Till closed",
          description: "The cash count is saved.",
          shift: "closed",
          tillClose: closedSummary,
        })
        toast.success("Till closed.")
      }
      // Cash in, cash out and a till close post to the books, so the till,
      // reconciliation (under the cash prefix), Home and reports all change.
      void refreshAfterPosting(queryClient).then((refreshed) => {
        if (!refreshed && sessionRuntime.getSnapshot().epoch === dispatchEpoch)
          toast.warning(
            "The till action is saved. Reload the page to see the latest details."
          )
      })
    } catch (error) {
      if (sessionRuntime.getSnapshot().epoch !== dispatchEpoch) return
      const keepCommand =
        !succeeded &&
        dispatched &&
        (Boolean(previousCommand) || !isDefiniteRejection(error))
      if (!keepCommand) attemptedTillCommand.current = null
      setLifecycleLocked(keepCommand)
      const message = succeeded
        ? "The till action is saved. Reload the page to see the latest details."
        : error instanceof Error
          ? error.message
          : GENERIC_FAILURE_MESSAGE
      setLifecycleError(message)
      toast.error(message)
    } finally {
      lifecyclePendingRef.current = false
      if (sessionRuntime.getSnapshot().epoch === dispatchEpoch) {
        setMovePending(false)
        setClosePending(false)
      }
    }
  }
  const expenseCommand = useRef<{
    idempotency_key: string
    period_id: string
    amount: string
    category_id: string | null
    account_id: string | null
    memo?: string
    settlements: ReturnType<typeof buildSettlements>
  } | null>(null)
  const cardCommand = useRef<{
    idempotency_key: string
    period_id: string
    clearing_amount: string
    fee_amount: string
    bank_amount: string
    terminal_reference: string | null
  } | null>(null)
  const [expenseUncertain, setExpenseUncertain] = useState(false)
  const [cardUncertain, setCardUncertain] = useState(false)
  const [expensePending, setExpensePending] = useState(false)
  const [cardPending, setCardPending] = useState(false)
  const {
    markTouched: markExpensePeriodTouched,
    reset: resetExpensePeriodDefault,
    isDefault: expensePeriodIsDefault,
  } = useDefaultPeriod({
    periods: tillPeriods.data,
    effectiveDate: tillBusinessDate.data?.today,
    value: expensePeriod,
    onChange: setExpensePeriod,
    locked:
      selectedActionId !== "expense" || expensePending || expenseUncertain,
  })
  const {
    markTouched: markCardPeriodTouched,
    reset: resetCardPeriodDefault,
    isDefault: cardPeriodIsDefault,
  } = useDefaultPeriod({
    periods: tillPeriods.data,
    effectiveDate: tillBusinessDate.data?.today,
    value: cardPeriod,
    onChange: setCardPeriod,
    locked:
      selectedActionId !== "card-settlement" || cardPending || cardUncertain,
  })

  const openMut = useMutation({
    mutationFn: () => {
      const openingCash = nonnegativeMoney(opening)
      if (!openingCash) {
        return Promise.reject(
          new Error("Enter the starting cash in QAR, 0 or more.")
        )
      }
      return openCashSession({ opening_cash: openingCash })
    },
    onSuccess: async (session) => {
      // A starting float changes the till, Home and the dates a till may use.
      void refreshAfterPosting(queryClient)
      void queryClient.invalidateQueries({ queryKey: keys.transactionDate })
      if (session.id && session.status === "open") {
        setSelectedSessionId(session.id)
        setHasSelectedSession(true)
      }
      setOpening("0.00")
      setCounted("")
      setClosePeriod("")
      resetClosePeriodDefault()
      setNoteCounts({})
      setCompletion({
        actionId: "cash-shift",
        title: "Till opened",
        description: "Cash sales now go to this till.",
        shift: "opened",
      })
      toast.success("Till opened.")
    },
  })
  const openTill = () => {
    if (!validOpening || openMut.isPending) return
    openMut.mutate()
  }

  const cardClearing = parseStaffMoney(cardClear)
  const cardBankAmount = parseStaffMoney(cardBank)
  const cardFeeAmount = parseStaffMoney(cardFee)
  const cardAmountsValid = Boolean(
    cardClearing &&
    cardBankAmount &&
    cardFeeAmount &&
    cardClearing !== "0.00" &&
    cardBankAmount !== "0.00" &&
    ![cardClearing, cardBankAmount, cardFeeAmount].some((value) =>
      value?.startsWith("-")
    )
  )
  const cardBalanced =
    cardAmountsValid &&
    addMoney(cardBankAmount!, cardFeeAmount!) === cardClearing
  const validCardSettlement = Boolean(cardPeriod) && cardBalanced

  const expenseTender = settlementsDraftTotal(expenseSettle, false)
  const expenseMoney = parseStaffMoney(expenseAmount.trim() || "0.00")
  const expenseAmountValid = Boolean(
    expenseMoney && expenseMoney !== "0.00" && !expenseMoney.startsWith("-")
  )
  const expensePaymentValid = hasValidSettlements(expenseSettle, false)
  const expensePaymentMatches =
    expensePaymentValid && expenseMoney === expenseTender
  const expenseValid = Boolean(
    expensePeriod &&
    expenseAccount &&
    expenseAmountValid &&
    expensePaymentMatches
  )

  const availableActions = MONEY_ACTIONS.filter(
    (action) =>
      (!action.requiresBooks || books) &&
      (!action.permission || can(user, action.permission))
  )
  const selectedAction = availableActions.find(
    (action) => action.id === selectedActionId
  )
  // A category typed or edited and not yet saved.
  const categoryDirty =
    categoryEditId && categoryEditFrom
      ? categoryName.trim() !== categoryEditFrom.name ||
        categoryAccount !== categoryEditFrom.accountId
      : Boolean(categoryName.trim() || categoryAccount)
  const actionDirty =
    !completion &&
    ((selectedActionId === "expense-categories" && categoryDirty) ||
      (selectedActionId === "cash-shift" &&
        Boolean(
          opening !== "0.00" ||
          counted ||
          (closePeriod && !closePeriodIsDefault) ||
          Object.values(noteCounts).some((count) => count.trim())
        )) ||
      (selectedActionId === "cash-movement" &&
        Boolean(
          moveAmount ||
          (movePeriod && !movePeriodIsDefault) ||
          trimmedMoveReason ||
          moveKind !== "in"
        )) ||
      (selectedActionId === "expense" &&
        Boolean(
          expenseAmount ||
          (expensePeriod && !expensePeriodIsDefault) ||
          expenseAccount ||
          expenseCategory ||
          expenseMemo.trim() ||
          settlementEntered(expenseSettle)
        )) ||
      (selectedActionId === "card-settlement" &&
        Boolean(
          cardClear ||
          cardBank ||
          cardRef ||
          (cardPeriod && !cardPeriodIsDefault) ||
          cardFee !== "0.00"
        )))
  const workspaceBusy =
    lifecycleLocked ||
    openMut.isPending ||
    movePending ||
    closePending ||
    expensePending ||
    expenseUncertain ||
    categoryPending ||
    cardPending ||
    cardUncertain

  // Expense and card payout saves are guarded by their command refs, which
  // clear before the saved record opens. Their pending state would still read
  // true from the last render and block that navigation.
  const tillBusy =
    lifecycleLocked ||
    openMut.isPending ||
    movePending ||
    closePending ||
    categoryPending
  useRetainedPostingGuard(
    () =>
      lifecycleGuarded() ||
      expenseCommand.current !== null ||
      cardCommand.current !== null ||
      tillBusy
  )

  const close = () => {
    if (workspaceBusy || lifecycleGuarded()) return
    if (selectedSessionRemoved) setSelectedSessionId("")
    setLifecycleError(null)
    finishTask()
  }

  const startAnother = () => {
    if (!selectedAction || lifecycleGuarded()) return
    setLifecycleError(null)
    setSubmittedAction(null)
    switch (selectedAction.id) {
      case "cash-shift":
        setOpening("0.00")
        setCounted("")
        setNoteCounts({})
        setClosePeriod("")
        resetClosePeriodDefault()
        break
      case "cash-movement":
        setMoveKind("in")
        setMoveAmount("")
        setMoveReason("")
        setMovePeriod("")
        resetMovePeriodDefault()
        break
      case "expense":
        setExpenseError(null)
        setExpenseAmount("")
        setExpensePeriod("")
        resetExpensePeriodDefault()
        setExpenseAccount("")
        setExpenseCategory("")
        setExpenseMemo("")
        setExpenseSettle(EMPTY_SETTLEMENT)
        break
      case "expense-categories":
        setCategoryError(null)
        setCategoryEditId(null)
        setCategoryName("")
        setCategoryAccount("")
        break
      case "card-settlement":
        setCardError(null)
        setCardClear("")
        setCardFee("0.00")
        setCardBank("")
        setCardRef("")
        setCardPeriod("")
        resetCardPeriodDefault()
        break
      default:
        break
    }
    setCompletion(null)
  }

  const saveExpense = async () => {
    if (expensePending) return
    const retrying = expenseCommand.current !== null
    if (!retrying && !expenseValid) {
      setSubmittedAction("expense")
      return
    }
    const command = expenseCommand.current ?? {
      idempotency_key: expenseKey.key,
      period_id: expensePeriod,
      amount: parseStaffMoney(expenseAmount) ?? expenseAmount,
      category_id: expenseCategory || null,
      account_id: expenseAccount || null,
      ...(expenseMemo.trim() ? { memo: expenseMemo.trim() } : {}),
      settlements: buildSettlements(expenseSettle, false),
    }
    expenseCommand.current = command
    setExpenseError(null)
    setExpensePending(true)
    try {
      const document = await businessAction(() => postExpense(command))
      if (!document?.id || !document.doc_number)
        throw new Error(UNCERTAIN_OUTCOME_MESSAGE)
      expenseCommand.current = null
      setExpenseUncertain(false)
      expenseKey.rotate()
      setSubmittedAction(null)
      setExpenseAmount("")
      setExpensePeriod("")
      resetExpensePeriodDefault()
      setExpenseAccount("")
      setExpenseCategory("")
      setExpenseMemo("")
      setExpenseSettle(EMPTY_SETTLEMENT)
      toast.success("Expense saved.")
      void refreshAfterPosting(queryClient).then((refreshed) => {
        if (!refreshed)
          toast.warning(
            "Expense saved. Reload the page to see the latest details."
          )
      })
      setLocalOpen(false)
      if (onSaved) onSaved({ kind: "expense", id: document.id })
      else onTaskClosed?.()
    } catch (error) {
      const keepCommand = retrying || !isDefiniteRejection(error)
      setExpenseUncertain(keepCommand)
      const message =
        error instanceof Error ? error.message : GENERIC_FAILURE_MESSAGE
      if (keepCommand) toast.error(message)
      else {
        expenseCommand.current = null
        expenseKey.rotate()
        setExpenseError(message)
      }
    } finally {
      setExpensePending(false)
    }
  }

  const saveCard = async () => {
    if (cardPending) return
    const retrying = cardCommand.current !== null
    if (!retrying && !validCardSettlement) {
      setSubmittedAction("card-settlement")
      return
    }
    const command = cardCommand.current ?? {
      idempotency_key: cardKey.key,
      period_id: cardPeriod,
      clearing_amount: parseStaffMoney(cardClear) ?? cardClear,
      fee_amount: parseStaffMoney(cardFee) ?? cardFee,
      bank_amount: parseStaffMoney(cardBank) ?? cardBank,
      terminal_reference: cardRef || null,
    }
    cardCommand.current = command
    setCardError(null)
    setCardPending(true)
    try {
      const settlement = await businessAction(() => postCardSettlement(command))
      if (!settlement.document?.id || !settlement.document.doc_number)
        throw new Error(UNCERTAIN_OUTCOME_MESSAGE)
      cardCommand.current = null
      setCardUncertain(false)
      cardKey.rotate()
      setSubmittedAction(null)
      setCardClear("")
      setCardFee("0.00")
      setCardBank("")
      setCardRef("")
      setCardPeriod("")
      resetCardPeriodDefault()
      toast.success("Card payout saved.")
      void refreshAfterPosting(queryClient).then((refreshed) => {
        if (!refreshed)
          toast.warning(
            "Card payout saved. Reload the page to see the latest details."
          )
      })
      finishTask()
    } catch (error) {
      const keepCommand = retrying || !isDefiniteRejection(error)
      setCardUncertain(keepCommand)
      const message =
        error instanceof Error ? error.message : GENERIC_FAILURE_MESSAGE
      if (keepCommand) toast.error(message)
      else {
        cardCommand.current = null
        cardKey.rotate()
        setCardError(message)
      }
    } finally {
      setCardPending(false)
    }
  }

  // Which till state the till tasks show.
  const cashMode:
    | "shared"
    | "loading"
    | "needs-till"
    | "open"
    | "move"
    | "close" = sharedOpenSession
    ? "shared"
    : !(sessions.isSuccess || lifecycleLocked)
      ? "loading"
      : !lifecycleLocked &&
          sessions.isSuccess &&
          !sessions.isFetching &&
          openSessions.length === 0
        ? selectedActionId === "cash-movement"
          ? "needs-till"
          : "open"
        : selectedActionId === "cash-movement"
          ? "move"
          : "close"

  const submitTask = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    switch (selectedActionId) {
      case "cash-movement":
        if (cashMode === "move" && !moveBlocked) void postTillCommand("move")
        break
      case "cash-shift":
        if (completion) break
        if (cashMode === "open") openTill()
        else if (cashMode === "close" && !closeBlocked)
          void postTillCommand("close")
        break
      case "expense":
        void saveExpense()
        break
      case "card-settlement":
        void saveCard()
        break
      default:
        break
    }
  }

  const handleCloseComplete = () => {
    setCompletion(null)
    setSubmittedAction(null)
    onCloseComplete?.()
  }

  if (!selectedAction) return null

  // Payment tasks: the payment sheet owns its fields, key and recovery.
  const paymentTask: Omit<
    MoneyFormProps,
    "icon" | "onClose" | "onCloseComplete" | "onSaved"
  > | null = (() => {
    const base = { initialPartyId, open }
    switch (selectedAction.id) {
      case "customer-payment":
        return {
          ...base,
          title: "Take customer payment",
          historicalOperation: "customer_receipt" as const,
          partyMode: "customer" as const,
          allowAllocations: true,
          allocateKind: "receivable" as const,
          submitLabel: "Save payment",
          savedMessage: "Payment saved.",
          onSubmit: (payload: MoneyFormPayload) =>
            businessAction(() => postReceipt(payload)),
        }
      case "customer-deposit":
        return {
          ...base,
          title: "Take customer deposit",
          historicalOperation: "customer_deposit" as const,
          partyMode: "customer" as const,
          allowAllocations: true,
          allocateKind: "receivable" as const,
          submitLabel: "Save deposit",
          savedMessage: "Deposit saved.",
          onSubmit: (payload: MoneyFormPayload) =>
            businessAction(() => postDeposit(payload)),
        }
      case "customer-deposit-refund":
        return {
          ...base,
          title: "Refund customer deposit",
          partyMode: "customer" as const,
          allowAllocations: false,
          submitLabel: "Save deposit refund",
          savedMessage: "Deposit refund saved.",
          onSubmit: (payload: MoneyFormPayload) =>
            businessAction(() => postDepositRefund(payload)),
        }
      case "supplier-payment":
        return {
          ...base,
          title: "Pay supplier",
          historicalOperation: "supplier_payment" as const,
          partyMode: "supplier" as const,
          allowAllocations: true,
          allocateKind: "payable" as const,
          submitLabel: "Save payment",
          savedMessage: "Payment saved.",
          onSubmit: (payload: MoneyFormPayload) =>
            businessAction(() => postPayment(payload)),
        }
      case "supplier-advance":
        return {
          ...base,
          title: "Send supplier advance",
          historicalOperation: "supplier_advance" as const,
          partyMode: "supplier" as const,
          allowAllocations: true,
          allocateKind: "payable" as const,
          submitLabel: "Save advance",
          savedMessage: "Advance saved.",
          onSubmit: (payload: MoneyFormPayload) =>
            businessAction(() => postAdvance(payload)),
        }
      case "supplier-advance-refund":
        return {
          ...base,
          title: "Receive supplier advance refund",
          partyMode: "supplier" as const,
          allowAllocations: false,
          submitLabel: "Save advance refund",
          savedMessage: "Advance refund saved.",
          onSubmit: (payload: MoneyFormPayload) =>
            businessAction(() => postAdvanceRefund(payload)),
        }
      default:
        return null
    }
  })()
  if (paymentTask) {
    return (
      <MoneyForm
        key={selectedAction.id}
        icon={selectedAction.icon}
        {...paymentTask}
        onClose={close}
        onCloseComplete={handleCloseComplete}
        onSaved={(document) => {
          setLocalOpen(false)
          if (onSaved) onSaved({ kind: "payment", id: document.id })
          else onTaskClosed?.()
        }}
      />
    )
  }

  const saveButton = (label: string, busy: boolean, disabled: boolean) => (
    <Button type="submit" disabled={disabled}>
      {busy ? (
        <>
          <Spinner data-icon="inline-start" />
          Saving…
        </>
      ) : (
        label
      )}
    </Button>
  )

  const tillReconciliation =
    selectedSessionVerified && canManageSelectedSession ? (
      <QueryGate
        isPending={reconciliation.isPending}
        error={reconciliation.error}
        onRetry={() => void reconciliation.refetch()}
        isRetrying={reconciliation.isFetching}
      >
        {reconciliation.data ? (
          <TillReconciliation reconciliation={reconciliation.data} />
        ) : null}
      </QueryGate>
    ) : null

  // While closing, the count and difference replace the till list.
  const tillHistory =
    showTillHistory && cashMode !== "close" ? (
      <RecordFieldSection title="Tills">
        <QueryGate
          isPending={sessions.isPending}
          error={sessions.error}
          onRetry={() => void sessions.refetch()}
          isRetrying={sessions.isFetching}
        >
          <RecordsTable
            rows={visibleCashSessions}
            emptyTitle="No tills yet"
            emptyDescription="Open the till to start taking cash."
            columns={[
              {
                id: "status",
                header: "Status",
                kind: "status",
                cell: (row) => (
                  <StatusDot tone={row.status === "open" ? "success" : "muted"}>
                    {staffLabel(row.status)}
                  </StatusDot>
                ),
              },
              {
                id: "open",
                header: "Start cash",
                cell: (row) => <MoneyText value={row.opening_cash} />,
              },
              {
                id: "exp",
                header: "Should be",
                hideOnMobile: true,
                cell: (row) =>
                  row.expected_cash ? (
                    <MoneyText value={row.expected_cash} />
                  ) : (
                    "—"
                  ),
              },
              {
                id: "var",
                header: "Difference",
                hideOnMobile: true,
                cell: (row) =>
                  row.variance_amount ? (
                    <MoneyText value={row.variance_amount} />
                  ) : (
                    "—"
                  ),
              },
            ]}
          />
        </QueryGate>
      </RecordFieldSection>
    ) : null

  const whichTill =
    !sharedOpenSession && (openSessions.length > 0 || selectedSessionId) ? (
      <RecordFieldSection title="Till">
        <RecordFieldRow
          icon={CashierIcon}
          label="Which till"
          htmlFor="lifecycle-session"
          labelWidth="wide"
        >
          <NativeSelect
            id="lifecycle-session"
            className="w-full min-w-0"
            dir="ltr"
            value={selectedSessionId}
            disabled={
              lifecycleLocked || !sessions.isSuccess || sessions.isFetching
            }
            aria-describedby="lifecycle-session-hint"
            onChange={(event) => {
              if (
                lifecycleGuarded() ||
                !sessions.isSuccess ||
                sessions.isFetching
              )
                return
              if (
                openSessions.some(
                  (session) => session.id === event.target.value
                )
              ) {
                setSelectedSessionId(event.target.value)
                setHasSelectedSession(true)
              }
            }}
          >
            <NativeSelectOption value="" disabled>
              Choose an open till
            </NativeSelectOption>
            {selectedSessionId && !openSession ? (
              <NativeSelectOption value={selectedSessionId}>
                This till is no longer open
              </NativeSelectOption>
            ) : null}
            {openSessions.map((session, index) => {
              const when = formatQatar(session.opened_at)
              const shared = openSessions.filter(
                (item) => formatQatar(item.opened_at) === when
              ).length
              return (
                <NativeSelectOption key={session.id} value={session.id}>
                  {shared > 1
                    ? `Opened ${when} (${index + 1})`
                    : `Opened ${when}`}
                </NativeSelectOption>
              )
            })}
          </NativeSelect>
          <p
            id="lifecycle-session-hint"
            className="text-sm text-muted-foreground empty:hidden"
          >
            {lifecycleLocked
              ? "This action stays on the till you chose."
              : sessions.isFetching
                ? "Loading tills…"
                : !sessions.isSuccess
                  ? "Tills couldn’t be loaded. Your choice is kept."
                  : selectedSessionId && !openSession
                    ? "This till is closed. Choose another."
                    : !selectedSessionId
                      ? "Choose a till."
                      : null}
          </p>
        </RecordFieldRow>
      </RecordFieldSection>
    ) : null

  const lifecycleAlert = lifecycleError ? (
    <Alert variant="destructive">
      <AlertTitle>
        {lifecycleLocked
          ? "We couldn’t confirm the till action"
          : "Till action not done"}
      </AlertTitle>
      <AlertDescription>
        {lifecycleError}
        {lifecycleLocked
          ? " Try again — it won’t be saved twice."
          : " Review the details, then try again."}
      </AlertDescription>
    </Alert>
  ) : null

  const sharedTill = sharedOpenSession ? (
    <QueryGate
      isPending={sessions.isPending}
      error={sessions.error}
      onRetry={() => void sessions.refetch()}
      isRetrying={sessions.isFetching}
    >
      <Alert role="status" layout="stacked">
        <AlertTitle>Till is open</AlertTitle>
        <AlertDescription>
          Open since {formatQatar(sharedOpenSession.opened_at)}. The owner or an
          accountant manages it.
        </AlertDescription>
        <Button
          type="button"
          onClick={() => {
            if (!newSale) return
            close()
            newSale.openSale()
          }}
          disabled={!newSale}
        >
          New sale
        </Button>
      </Alert>
    </QueryGate>
  ) : null

  const periodRowProps = (
    idPrefix: string,
    value: string,
    automatic: boolean,
    pending: boolean
  ) => ({
    idPrefix,
    date: todayOnly,
    periods: tillPeriods,
    value,
    automatic,
    pending,
    showErrors,
  })

  let body: ReactNode = null
  let footer: ReactNode = null
  let submits = false

  if (selectedAction.tab === "cash") {
    if (completion?.actionId === "cash-shift") {
      body = (
        <CashShiftSuccess
          title={completion.title}
          description={completion.description}
          outcome={completion.shift === "closed" ? "closed" : "opened"}
          tillClose={
            completion.shift === "closed" ? completion.tillClose : undefined
          }
          nextLabel={
            completion.shift === "opened" && newSale ? "New sale" : "Done"
          }
          onNext={() => {
            const startSale = completion.shift === "opened" && newSale
            close()
            if (startSale) newSale.openSale()
          }}
          onPrint={() => window.print()}
          printOnShow={completion.shift === "closed"}
        />
      )
    } else {
      let task: ReactNode = null
      if (cashMode === "needs-till") {
        task = (
          <Alert>
            <AlertTitle>Open the till first</AlertTitle>
            <Button
              type="button"
              size="sm"
              onClick={() =>
                onTaskChange
                  ? onTaskChange("cash-shift")
                  : setSelectedActionId("cash-shift")
              }
            >
              Go to till
            </Button>
          </Alert>
        )
      } else if (cashMode === "open") {
        const openingInvalid = Boolean(opening.trim() && !validOpening)
        submits = true
        task = (
          <>
            <RecordFieldSection title="Open till">
              <RecordFieldRow
                icon={Coins01Icon}
                label="Starting cash"
                htmlFor="till-open"
                labelWidth="wide"
                invalid={openingInvalid}
              >
                <Input
                  id="till-open"
                  value={opening}
                  onChange={(event) => setOpening(event.target.value)}
                  inputMode="decimal"
                  autoComplete="off"
                  aria-invalid={openingInvalid}
                  aria-describedby={
                    openingInvalid ? "till-open-error" : undefined
                  }
                />
                {openingInvalid ? (
                  <FieldError id="till-open-error">
                    Enter the starting cash in QAR, 0 or more.
                  </FieldError>
                ) : null}
              </RecordFieldRow>
            </RecordFieldSection>
            {openMut.error ? (
              <Alert variant="destructive">
                <AlertTitle>Not saved</AlertTitle>
                <AlertDescription>
                  {openMut.error instanceof Error
                    ? openMut.error.message
                    : GENERIC_FAILURE_MESSAGE}
                </AlertDescription>
              </Alert>
            ) : null}
          </>
        )
        footer = (
          <RecordAddFooter
            summary={
              validOpening ? `Starting cash ${formatQar(validOpening)}` : null
            }
          >
            <Button type="submit" disabled={openMut.isPending || !validOpening}>
              {openMut.isPending ? (
                <>
                  <Spinner data-icon="inline-start" />
                  Opening…
                </>
              ) : (
                "Open till"
              )}
            </Button>
          </RecordAddFooter>
        )
      } else if (cashMode === "move") {
        submits = true
        const moveHint = !selectedSessionVerified
          ? "Choose an open till first."
          : !validMoveAmount ||
              validMoveAmount === "0.00" ||
              validMoveAmount.startsWith("-")
            ? "Enter an amount above zero."
            : !movePeriod
              ? "Choose an open accounting period."
              : null
        task = (
          <fieldset disabled={lifecycleLocked} className="contents">
            <RecordFieldSection title="Cash in or out">
              <RecordFieldRow
                icon={ArrowUpDownIcon}
                label="Cash in or out"
                htmlFor="move-kind"
                labelId="move-kind-label"
                labelWidth="wide"
              >
                <ToggleGroup
                  id="move-kind"
                  variant="outline"
                  disabled={lifecycleLocked}
                  aria-labelledby="move-kind-label"
                  value={[moveKind]}
                  onValueChange={(next) => {
                    const selected =
                      next.find((value) => value !== moveKind) ?? next[0]
                    if (selected && !lifecycleGuarded()) setMoveKind(selected)
                  }}
                >
                  <ToggleGroupItem value="in">Cash in</ToggleGroupItem>
                  <ToggleGroupItem value="out">Cash out</ToggleGroupItem>
                </ToggleGroup>
              </RecordFieldRow>
              <RecordFieldRow
                icon={Money01Icon}
                label="Amount"
                htmlFor="move-amt"
                labelWidth="wide"
              >
                <Input
                  id="move-amt"
                  value={moveAmount}
                  onChange={(event) => {
                    if (!lifecycleGuarded()) setMoveAmount(event.target.value)
                  }}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0.00"
                />
              </RecordFieldRow>
              <RecordFieldRow
                icon={Note01Icon}
                label="Reason"
                htmlFor="move-reason"
                labelWidth="wide"
              >
                <Input
                  id="move-reason"
                  value={moveReason}
                  onChange={(event) => {
                    if (!lifecycleGuarded()) setMoveReason(event.target.value)
                  }}
                  maxLength={500}
                  autoComplete="off"
                  placeholder="Optional"
                />
              </RecordFieldRow>
            </RecordFieldSection>
            <TaskDateRows
              {...periodRowProps(
                "move",
                movePeriod,
                movePeriodIsDefault,
                lifecycleLocked
              )}
              onChange={(period) => {
                if (lifecycleGuarded()) return
                markMovePeriodTouched()
                setMovePeriod(period)
              }}
            />
          </fieldset>
        )
        footer = (
          <RecordAddFooter
            summary={
              lifecycleLocked || !moveHint
                ? validMoveAmount
                  ? `${moveKind === "out" ? "Cash out" : "Cash in"} ${formatQar(validMoveAmount)}`
                  : null
                : moveHint
            }
          >
            {saveButton("Save cash in or out", movePending, moveBlocked)}
          </RecordAddFooter>
        )
      } else if (cashMode === "close") {
        submits = true
        const differenceSummary = (() => {
          if (!countedDifference) return null
          const kind = differenceKind(countedDifference)
          return kind.tone === "none"
            ? "No difference"
            : `${kind.tone === "short" ? "Short" : "Over"} ${formatQar(kind.amount)}`
        })()
        task = (
          <CloseTillBody
            counted={counted}
            onCountedChange={(value) => {
              if (!lifecycleGuarded()) setCounted(value)
            }}
            noteCounts={noteCounts}
            onNoteCountsChange={(next) => {
              if (lifecycleGuarded()) return
              setNoteCounts(next)
              const total = noteTotal(next)
              if (total) setCounted(total)
            }}
            reconciliation={reconciliation.data}
            expectedCash={expectedCash}
            countedCash={validCountedCash}
            difference={countedDifference}
            countedValid={countedValid}
            reviewHint={reviewHint}
            locked={lifecycleLocked || closePending}
            showExpectedRetry={
              selectedSessionVerified &&
              !reconciliation.isPending &&
              !reconciliation.data
            }
            onRetryExpected={() => void reconciliation.refetch()}
          >
            <TaskDateRows
              {...periodRowProps(
                "close",
                closePeriod,
                closePeriodIsDefault,
                lifecycleLocked || closePending
              )}
              onChange={(period) => {
                if (lifecycleGuarded()) return
                markClosePeriodTouched()
                setClosePeriod(period)
              }}
            />
          </CloseTillBody>
        )
        footer = (
          <RecordAddFooter
            summary={
              differenceSummary ??
              (countedValid ? reviewHint : "Enter the counted cash.")
            }
          >
            <Button type="submit" disabled={closeBlocked}>
              {closePending ? (
                <>
                  <Spinner data-icon="inline-start" />
                  Closing…
                </>
              ) : (
                "Close and print"
              )}
            </Button>
          </RecordAddFooter>
        )
      }
      body = (
        <>
          {sharedTill}
          {whichTill}
          {lifecycleAlert}
          {task}
          {(selectedAction.id === "cash-movement" || cashMode === "close") &&
          tillReconciliation ? (
            <Collapsible>
              <CollapsibleTrigger
                render={<Button type="button" variant="ghost" size="sm" />}
              >
                Till summary
              </CollapsibleTrigger>
              <CollapsibleContent className="mt-2">
                {tillReconciliation}
              </CollapsibleContent>
            </Collapsible>
          ) : (
            tillReconciliation
          )}
          {tillHistory}
        </>
      )
    }
  } else if (selectedAction.tab === "dues") {
    body = (
      <section className="flex flex-col gap-4">
        <div>
          <ToggleGroup
            aria-label="Due queue kind"
            value={[dueKind]}
            onValueChange={(values) => {
              const value = values[0]
              if (value === "receivable" || (books && value === "payable"))
                setDueKind(value)
            }}
          >
            <ToggleGroupItem value="receivable">Customer due</ToggleGroupItem>
            {books ? (
              <ToggleGroupItem value="payable">Supplier due</ToggleGroupItem>
            ) : null}
          </ToggleGroup>
        </div>
        <QueryGate
          isPending={dues.isPending}
          error={dues.error}
          onRetry={() => void dues.refetch()}
          isRetrying={dues.isFetching}
        >
          <RecordsTable
            rows={(dues.data ?? []).map((row) => ({
              ...row,
              id: row.document_id,
            }))}
            emptyTitle="Nothing due"
            rowLink={(row) => ({
              to: "/documents/$documentId" as const,
              params: { documentId: row.document_id },
            })}
            rowLinkColumn={{
              header: "Document",
              label: (row) => row.doc_number,
            }}
            columns={[
              {
                id: "open",
                header: "Still owed",
                width: "money",
                numeric: true,
                cell: (row) => <MoneyText value={row.open_amount} />,
              },
              {
                id: "party",
                header: dueKind === "receivable" ? "Customer" : "Supplier",
                cell: (row) => row.party_name,
              },
              {
                id: "status",
                header: "Status",
                kind: "status",
                cell: (row) => {
                  const due =
                    DUE_STATUS[row.due_status] ?? DUE_STATUS.unavailable
                  return <StatusDot tone={due.tone}>{due.label}</StatusDot>
                },
              },
              {
                id: "due",
                header: "Due",
                cell: (row) =>
                  row.due_on ? formatBusinessDate(row.due_on) : "Unavailable",
              },
            ]}
          />
        </QueryGate>
      </section>
    )
    const dueCount = dues.data?.length ?? 0
    footer = (
      <RecordAddFooter
        summary={
          dues.data
            ? `${dueCount} ${dueCount === 1 ? "document" : "documents"} due`
            : null
        }
      >
        <Button type="button" onClick={close}>
          Done
        </Button>
      </RecordAddFooter>
    )
  } else if (books && selectedAction.tab === "categories") {
    const clearCategoryDraft = () => {
      setCategoryError(null)
      setCategoryEditId(null)
      setCategoryName("")
      setCategoryAccount("")
    }
    const saveCategory = async () => {
      setCategoryError(null)
      setCategoryPending(true)
      try {
        if (categoryEditId) {
          await businessAction(() =>
            updateExpenseCategory(categoryEditId, {
              name: categoryName.trim(),
              account_id: categoryAccount,
            })
          )
        } else {
          await businessAction(() =>
            createExpenseCategory({
              name: categoryName.trim(),
              account_id: categoryAccount,
            })
          )
        }
        toast.success("Expense category saved.")
        clearCategoryDraft()
        await queryClient.invalidateQueries({
          queryKey: keys.expenseCategories,
        })
      } catch (error) {
        setCategoryError(
          errorMessage(error, "The category wasn't saved. Try again.")
        )
      } finally {
        setCategoryPending(false)
      }
    }
    const toggleCategory = async (row: ExpenseCategory) => {
      setCategoryError(null)
      setCategoryPending(true)
      try {
        await businessAction(() =>
          updateExpenseCategory(row.id, {
            name: row.name,
            account_id: row.account_id,
            is_active: !row.is_active,
          })
        )
        await queryClient.invalidateQueries({
          queryKey: keys.expenseCategories,
        })
        toast.success(
          row.is_active
            ? "Expense category deactivated."
            : "Expense category activated."
        )
      } catch (error) {
        setCategoryError(
          errorMessage(error, "The category wasn't changed. Try again.")
        )
      } finally {
        setCategoryPending(false)
      }
    }
    body = (
      <>
        {categoryError ? (
          <Alert variant="destructive">
            <AlertTitle>Not saved</AlertTitle>
            <AlertDescription>{categoryError}</AlertDescription>
          </Alert>
        ) : null}
        <RecordFieldSection
          title={categoryEditId ? "Edit category" : "New category"}
        >
          <RecordFieldRow
            icon={Tag01Icon}
            label="Name"
            htmlFor="category-name"
            labelWidth="wide"
          >
            <Input
              id="category-name"
              value={categoryName}
              onChange={(event) => setCategoryName(event.target.value)}
              autoComplete="off"
            />
          </RecordFieldRow>
          <AccountField
            id="category-account"
            label="Expense account"
            value={categoryAccount}
            onChange={setCategoryAccount}
            manualOnly
            filter={(account) =>
              account.is_active &&
              account.nature === "expense" &&
              EXPENSE_ACCOUNT_GROUPS.includes(account.report_group) &&
              !account.is_control
            }
          />
          {categoryEditId ? (
            <div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={categoryPending}
                onClick={clearCategoryDraft}
              >
                Cancel edit
              </Button>
            </div>
          ) : null}
        </RecordFieldSection>
        <RecordFieldSection title="Categories">
          <QueryGate
            isPending={categories.isPending}
            error={categories.error}
            onRetry={() => void categories.refetch()}
            isRetrying={categories.isFetching}
          >
            <RecordsTable
              density="register"
              dividers={false}
              columnFit
              rows={categories.data ?? []}
              caption="Expense categories"
              emptyTitle="No expense categories"
              columns={[
                {
                  id: "name",
                  header: "Category",
                  width: "identity",
                  cell: (row) => <TextCell value={row.name} />,
                },
                {
                  id: "account",
                  header: "Account",
                  hideOnMobile: true,
                  cell: (row) => (
                    <TextCell
                      value={`${row.account_code} ${row.account_name}`}
                    />
                  ),
                },
                {
                  id: "status",
                  header: "Status",
                  kind: "status",
                  cell: (row) => (
                    <StatusDot tone={row.is_active ? "success" : "muted"}>
                      {row.is_active ? "Active" : "Inactive"}
                    </StatusDot>
                  ),
                },
              ]}
              rowActions={(row) => (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={categoryPending}
                        aria-label={`Actions for ${row.name}`}
                      />
                    }
                  >
                    <HugeiconsIcon
                      icon={MoreHorizontalIcon}
                      aria-hidden="true"
                    />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuGroup>
                      <DropdownMenuItem
                        aria-label={`Edit ${row.name}`}
                        onClick={() => {
                          setCategoryError(null)
                          setCategoryEditId(row.id)
                          setCategoryEditFrom({
                            name: row.name,
                            accountId: row.account_id,
                          })
                          setCategoryName(row.name)
                          setCategoryAccount(row.account_id)
                        }}
                      >
                        <HugeiconsIcon
                          icon={PencilEdit02Icon}
                          aria-hidden="true"
                        />
                        Edit
                      </DropdownMenuItem>
                      {row.is_active ? (
                        <DropdownMenuItem
                          variant="destructive"
                          aria-label={`Deactivate ${row.name}`}
                          onClick={() => setCategoryToDeactivate(row)}
                        >
                          <HugeiconsIcon
                            icon={Cancel01Icon}
                            aria-hidden="true"
                          />
                          Deactivate
                        </DropdownMenuItem>
                      ) : (
                        <DropdownMenuItem
                          aria-label={`Activate ${row.name}`}
                          onClick={() => void toggleCategory(row)}
                        >
                          <HugeiconsIcon
                            icon={CheckmarkCircle02Icon}
                            aria-hidden="true"
                          />
                          Activate
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            />
            <AlertDialog
              open={categoryToDeactivate !== null}
              onOpenChange={(next) => {
                if (!next && !categoryPending) setCategoryToDeactivate(null)
              }}
            >
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>
                    Deactivate {categoryToDeactivate?.name}?
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    It stops showing when you record an expense. Past expenses
                    keep it, and you can activate it again.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={categoryPending}>
                    Keep active
                  </AlertDialogCancel>
                  <AlertDialogAction
                    variant="destructive"
                    disabled={categoryPending}
                    onClick={() => {
                      const row = categoryToDeactivate
                      setCategoryToDeactivate(null)
                      if (row) void toggleCategory(row)
                    }}
                  >
                    Deactivate
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </QueryGate>
        </RecordFieldSection>
      </>
    )
    footer = (
      <RecordAddFooter>
        <Button
          type="button"
          disabled={categoryPending || !categoryName.trim() || !categoryAccount}
          onClick={() => void saveCategory()}
        >
          {categoryPending ? (
            <>
              <Spinner data-icon="inline-start" />
              Saving…
            </>
          ) : categoryEditId ? (
            "Save category"
          ) : (
            "Create category"
          )}
        </Button>
      </RecordAddFooter>
    )
  } else if (books && selectedAction.tab === "expense") {
    submits = true
    const expenseLocked = expensePending || expenseUncertain
    const amountError =
      showErrors && !expenseAmountValid ? "Enter an amount above zero." : null
    const accountError =
      showErrors && !expenseAccount ? "Choose an expense account." : null
    const paymentError = !showErrors
      ? null
      : !expensePaymentValid
        ? "Enter how the expense was paid."
        : expenseAmountValid && !expensePaymentMatches
          ? "The payment must match the expense amount."
          : null
    body = (
      <>
        {expenseError ? (
          <Alert variant="destructive">
            <AlertTitle>Not saved</AlertTitle>
            <AlertDescription>{expenseError}</AlertDescription>
          </Alert>
        ) : null}
        {expenseUncertain ? (
          <Alert variant="warning">
            <AlertTitle>We couldn’t confirm the expense was saved</AlertTitle>
            <AlertDescription>
              Editing and closing are locked. Use Try again — it won’t be saved
              twice.
            </AlertDescription>
          </Alert>
        ) : null}
        <fieldset disabled={expenseLocked} className="contents">
          <RecordFieldSection title="Expense">
            <RecordFieldRow
              icon={Tag01Icon}
              label="Expense category"
              htmlFor="ex-category"
              labelWidth="wide"
            >
              <NativeSelect
                id="ex-category"
                className="w-full"
                value={expenseCategory}
                onChange={(event) => {
                  const categoryId = event.target.value
                  setExpenseCategory(categoryId)
                  const category = categories.data?.find(
                    (item) => item.id === categoryId
                  )
                  if (category) setExpenseAccount(category.account_id)
                }}
              >
                <NativeSelectOption value="">
                  Manual account / uncategorized
                </NativeSelectOption>
                {(categories.data ?? [])
                  .filter((category) => category.is_active)
                  .map((category) => (
                    <NativeSelectOption key={category.id} value={category.id}>
                      {category.name} · {category.account_code}{" "}
                      {category.account_name}
                    </NativeSelectOption>
                  ))}
              </NativeSelect>
            </RecordFieldRow>
            <AccountField
              id="ex-account"
              label="Expense account"
              value={expenseAccount}
              onChange={(value) => {
                setExpenseAccount(value)
                if (
                  expenseCategory &&
                  categories.data?.find((item) => item.id === expenseCategory)
                    ?.account_id !== value
                ) {
                  setExpenseCategory("")
                }
              }}
              filter={(account) =>
                account.nature === "expense" &&
                EXPENSE_ACCOUNT_GROUPS.includes(account.report_group) &&
                !account.is_control
              }
              error={accountError}
            />
            <RecordFieldRow
              icon={Money01Icon}
              label="Amount"
              htmlFor="ex-amt"
              labelWidth="wide"
              invalid={Boolean(amountError)}
            >
              <Input
                id="ex-amt"
                value={expenseAmount}
                onChange={(event) => setExpenseAmount(event.target.value)}
                inputMode="decimal"
                autoComplete="off"
                placeholder="0.00"
                aria-invalid={Boolean(amountError)}
                aria-describedby={amountError ? "ex-amt-error" : undefined}
              />
              {amountError ? (
                <FieldError id="ex-amt-error">{amountError}</FieldError>
              ) : null}
            </RecordFieldRow>
            <RecordFieldRow
              icon={Note01Icon}
              label="Note"
              htmlFor="ex-memo"
              labelWidth="wide"
            >
              <Input
                id="ex-memo"
                value={expenseMemo}
                onChange={(event) => setExpenseMemo(event.target.value)}
                autoComplete="off"
                maxLength={500}
                placeholder="Optional"
              />
            </RecordFieldRow>
          </RecordFieldSection>
          <RecordFieldSection title="Payment">
            <SettlementFields
              value={expenseSettle}
              onChange={setExpenseSettle}
              allowOnAccount={false}
              showCashSession
            />
            {paymentError ? <FieldError>{paymentError}</FieldError> : null}
          </RecordFieldSection>
          <TaskDateRows
            {...periodRowProps(
              "ex",
              expensePeriod,
              expensePeriodIsDefault,
              expenseLocked
            )}
            onChange={(period) => {
              markExpensePeriodTouched()
              setExpensePeriod(period)
            }}
          />
        </fieldset>
      </>
    )
    footer = (
      <RecordAddFooter
        summary={
          expenseAmountValid
            ? `Paid ${formatQar(expenseTender ?? "0.00")} of ${formatQar(expenseMoney!)}`
            : null
        }
      >
        {saveButton(
          expenseUncertain ? "Try again" : "Save expense",
          expensePending,
          expensePending
        )}
      </RecordAddFooter>
    )
  } else if (books && selectedAction.tab === "card") {
    submits = true
    const cardLocked = cardPending || cardUncertain
    const clearError =
      showErrors &&
      (!cardClearing || cardClearing === "0.00" || cardClearing.startsWith("-"))
        ? "Enter the card total above zero."
        : null
    const feeError =
      showErrors && (!cardFeeAmount || cardFeeAmount.startsWith("-"))
        ? "Enter the fees in QAR, 0 or more."
        : null
    const bankError = !showErrors
      ? null
      : !cardBankAmount ||
          cardBankAmount === "0.00" ||
          cardBankAmount.startsWith("-")
        ? "Enter the amount that reached the bank."
        : cardAmountsValid && !cardBalanced
          ? "Bank plus fees must equal the card total."
          : null
    body = (
      <>
        {cardError ? (
          <Alert variant="destructive">
            <AlertTitle>Not saved</AlertTitle>
            <AlertDescription>{cardError}</AlertDescription>
          </Alert>
        ) : null}
        {cardUncertain ? (
          <Alert variant="warning">
            <AlertTitle>
              We couldn’t confirm the card payout was saved
            </AlertTitle>
            <AlertDescription>
              Editing and closing are locked. Use Try again — it won’t be saved
              twice.
            </AlertDescription>
          </Alert>
        ) : null}
        <fieldset disabled={cardLocked} className="contents">
          <RecordFieldSection title="Card payout">
            <CardAmountRow
              id="cd-clear"
              icon={CreditCardIcon}
              label="Card total"
              value={cardClear}
              onChange={setCardClear}
              error={clearError}
            />
            <CardAmountRow
              id="cd-fee"
              icon={Coins01Icon}
              label="Fees"
              value={cardFee}
              onChange={setCardFee}
              error={feeError}
            />
            <CardAmountRow
              id="cd-bank"
              icon={BankIcon}
              label="Amount in bank"
              value={cardBank}
              onChange={setCardBank}
              error={bankError}
            />
            <RecordFieldRow
              icon={Note01Icon}
              label="Terminal reference"
              htmlFor="cd-ref"
              labelWidth="wide"
            >
              <Input
                id="cd-ref"
                value={cardRef}
                onChange={(event) => setCardRef(event.target.value)}
                autoComplete="off"
                placeholder="Optional"
              />
            </RecordFieldRow>
          </RecordFieldSection>
          <TaskDateRows
            {...periodRowProps(
              "cd",
              cardPeriod,
              cardPeriodIsDefault,
              cardLocked
            )}
            onChange={(period) => {
              markCardPeriodTouched()
              setCardPeriod(period)
            }}
          />
        </fieldset>
      </>
    )
    footer = (
      <RecordAddFooter
        summary={
          cardAmountsValid
            ? cardBalanced
              ? `${formatQar(cardBankAmount!)} to the bank`
              : "Bank plus fees must equal the card total."
            : null
        }
      >
        {saveButton(
          cardUncertain ? "Try again" : "Save card payout",
          cardPending,
          cardPending
        )}
      </RecordAddFooter>
    )
  }

  return (
    <RecordAddSheet
      icon={selectedAction.icon}
      title={selectedAction.label}
      open={open}
      onOpenChange={(next) => {
        if (!next) close()
      }}
      onCloseComplete={handleCloseComplete}
      dirty={actionDirty}
      pending={workspaceBusy}
      onDiscard={startAnother}
      form={submits ? { onSubmit: submitTask, noValidate: true } : undefined}
      footer={footer}
    >
      <RecordSections>{body}</RecordSections>
    </RecordAddSheet>
  )
}

/** The accounting date rows of a task that always posts today. */
function TaskDateRows({
  idPrefix,
  date,
  periods,
  value,
  automatic,
  onChange,
  pending,
  showErrors,
}: {
  idPrefix: string
  date: ReturnType<typeof useTransactionDate>
  periods: UseQueryResult<OpenPeriod[]>
  value: string
  automatic: boolean
  onChange: (value: string) => void
  pending: boolean
  showErrors: boolean
}) {
  return (
    <RecordFieldSection title="Date">
      {periods.isError ? (
        <ErrorAlert
          error={periods.error}
          title="Accounting periods could not be loaded"
          recovery="Your changes are kept."
          onRetry={() => void periods.refetch()}
          isRetrying={periods.isFetching}
        />
      ) : null}
      <PostingDateRows
        date={date}
        idPrefix={idPrefix}
        pending={pending}
        showErrors={showErrors}
        period={{
          value,
          onChange,
          periods: periods.data,
          automatic,
          error:
            showErrors && !value ? "Choose an open accounting period." : null,
        }}
      />
    </RecordFieldSection>
  )
}

function CardAmountRow({
  id,
  icon,
  label,
  value,
  onChange,
  error,
}: {
  id: string
  icon: typeof Money01Icon
  label: string
  value: string
  onChange: (value: string) => void
  error: string | null
}) {
  return (
    <RecordFieldRow
      icon={icon}
      label={label}
      htmlFor={id}
      labelWidth="wide"
      invalid={Boolean(error)}
    >
      <Input
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        inputMode="decimal"
        autoComplete="off"
        placeholder="0.00"
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
    </RecordFieldRow>
  )
}

const DOCUMENT_LINK = buttonVariants({ variant: "link", size: "text-link" })

/** What should be in the till, the shop-wide card totals and their records. */
function TillReconciliation({
  reconciliation,
}: {
  reconciliation: DailyReconciliation
}) {
  return (
    <RecordPanel
      aria-labelledby="daily-reconciliation-heading"
      render={<section />}
      padding="default"
    >
      <SectionTitle id="daily-reconciliation-heading" level={3} size="sm">
        Daily cash check
      </SectionTitle>
      <dl className="mt-4 grid gap-3 sm:grid-cols-2">
        {(
          [
            ["Starting cash", reconciliation.opening_cash],
            ["Cash put in", reconciliation.cash_movements_in],
            ["Cash taken out", reconciliation.cash_movements_out],
            ["Cash received", reconciliation.cash_settlements_in],
            ["Cash paid out", reconciliation.cash_settlements_out],
            ["Should be in the till", reconciliation.expected_cash],
          ] as const
        ).map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 font-medium">
              <MoneyText value={value} />
            </dd>
          </div>
        ))}
      </dl>
      <section
        className="mt-4 border-t pt-4"
        aria-label="Card money waiting for the bank"
      >
        <SectionTitle level={4} size="sm">
          Shop-wide card totals
        </SectionTitle>
        <dl className="mt-3 grid gap-3 sm:grid-cols-3">
          {(
            [
              ["Collected", reconciliation.card_collected],
              ["Paid out", reconciliation.card_settled],
              ["Waiting for the bank", reconciliation.card_outstanding],
            ] as const
          ).map(([label, amount]) => (
            <div key={label}>
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="mt-1 font-medium">
                {amount.amount ? (
                  <MoneyText value={amount.amount} />
                ) : (
                  <Badge variant="outline">
                    {plainAvailability(amount.status)}
                  </Badge>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </section>
      {reconciliation.sources.length > 0 ? (
        <div className="mt-4 border-t pt-4">
          <SectionTitle level={4} size="sm" className="mb-2">
            Records in this till
          </SectionTitle>
          <RecordsTable
            rows={reconciliation.sources.map((row, index) => ({
              ...row,
              id: `${row.document_id}-${row.method}-${row.direction}-${index}`,
            }))}
            columns={[
              {
                id: "document",
                header: "Document",
                cell: (row) => (
                  <Link
                    to="/documents/$documentId"
                    params={{ documentId: row.document_id }}
                    className={DOCUMENT_LINK}
                  >
                    {row.doc_number}
                  </Link>
                ),
              },
              {
                id: "method",
                header: "Method",
                cell: (row) => plainMethod(row.method),
              },
              {
                id: "direction",
                header: "Direction",
                cell: (row) => plainDirection(row.direction),
              },
              {
                id: "amount",
                header: "Amount",
                numeric: true,
                width: "money",
                cell: (row) => <MoneyText value={row.amount} />,
              },
            ]}
          />
        </div>
      ) : null}
      {reconciliation.card_sources.length > 0 ? (
        <div className="mt-4 border-t pt-4">
          <SectionTitle level={4} size="sm" className="mb-2">
            Card payments, whole shop
          </SectionTitle>
          <RecordsTable
            rows={reconciliation.card_sources.map((row, index) => ({
              ...row,
              id: `${row.document_id}-${row.direction}-${index}`,
            }))}
            columns={[
              {
                id: "document",
                header: "Document",
                cell: (row) => (
                  <Link
                    to="/documents/$documentId"
                    params={{ documentId: row.document_id }}
                    className={DOCUMENT_LINK}
                  >
                    {row.doc_number}
                  </Link>
                ),
              },
              {
                id: "direction",
                header: "Direction",
                cell: (row) => plainDirection(row.direction),
              },
              {
                id: "amount",
                header: "Amount",
                numeric: true,
                width: "money",
                cell: (row) => <MoneyText value={row.amount} />,
              },
            ]}
          />
        </div>
      ) : null}
    </RecordPanel>
  )
}

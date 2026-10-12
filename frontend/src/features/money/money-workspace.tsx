import { useRetainedPostingGuard } from "@/components/command-palette/retained-posting-guard"
import { useBusinessAction } from "@/lib/use-business-action"
import { RecordPanel } from "@/components/ui/record-panel"
import { SearchField } from "@/components/search-field"
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription,
  EmptyContent,
} from "@/components/ui/empty"
import { FormSheet } from "@/components/form-sheet"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { StepFlow, StepPanel } from "@/components/step-flow"
import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Search01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { toast } from "sonner"

import { AccountField } from "@/components/account-field"
import { PeriodField } from "@/components/period-field"
import { MoneyText } from "@/components/money-text"
import {
  SectionTitle,
  WorkspaceHeader,
  WorkspaceTitle,
} from "@/components/workspace-heading"
import { SidebarTrigger } from "@/components/ui/sidebar"
import {
  Item,
  ItemMedia,
  ItemContent,
  ItemTitle,
  ItemDescription,
  ItemActions,
  ItemGroup,
} from "@/components/ui/item"
import { PostingReview } from "@/components/posting-review"
import { QueryGate } from "@/components/query-state"
import { RecordsTable } from "@/components/records-table"
import { SettlementFields } from "@/components/settlement-fields"
import { StatusBadge } from "@/components/staff-status"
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
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Input } from "@/components/ui/input"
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
import { useIdempotencyKey } from "@/lib/idempotency"
import { isDefiniteRejection } from "@/lib/http"
import {
  GENERIC_FAILURE_MESSAGE,
  UNCERTAIN_OUTCOME_MESSAGE,
} from "@/lib/plain-messages"
import { sessionRuntime } from "@/lib/session-runtime"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import type { OpenPeriod } from "@/lib/types"
import { addMoney, formatQar, parseStaffMoney, subMoney } from "@/lib/money"
import { formatQatar } from "@/lib/qatar"
import { NewSaleContext } from "@/features/sell/use-new-sale"
import { useDefaultPeriod } from "@/lib/use-default-period"
import { fetchTransactionDateReadiness } from "@/lib/transaction-date-api"
import {
  closedTillSummary,
  nonnegativeMoney,
  noteTotal,
  plainAvailability,
  plainDirection,
  plainMethod,
} from "./cash-shift"
import { CashShiftSuccess, CloseTillFlow } from "./cash-shift-flow"

import { can } from "@/lib/permissions"
import { isBooksRole } from "@/lib/roles"
import {
  buildSettlements,
  EMPTY_SETTLEMENT,
  hasValidSettlements,
  settlementsDraftTotal,
  type SettlementDraft,
} from "@/lib/settlement"
import {
  MoneyActionCompletion,
  MoneyForm,
  MoneyFormTaskHost,
  type MoneyFormPayload,
  type MoneyFormProps,
} from "./money-form"
import {
  initialActionFor,
  MONEY_ACTIONS,
  MONEY_DIRECTIONS,
  type MoneyActionId,
  type MoneyCompletion,
  type MoneyTask,
} from "./money-model"

type TillCommand =
  | { action: "move"; sessionId: string; body: Parameters<typeof moveCash>[1] }
  | {
      action: "close"
      sessionId: string
      body: Parameters<typeof closeCashSession>[1]
    }

export function MoneyWorkspace({
  initialTab,
  initialPartyId,
}: {
  initialTab?: MoneyTask
  initialPartyId?: string
} = {}) {
  const businessAction = useBusinessAction()
  const newSale = useContext(NewSaleContext)

  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  const queryClient = useQueryClient()
  const [search, setSearch] = useState("")
  const [selectedActionId, setSelectedActionId] =
    useState<MoneyActionId | null>(initialActionFor(initialTab))
  const returnFocusActionId = useRef<MoneyActionId | null>(null)
  const [confirmFullPageDiscard, setConfirmFullPageDiscard] = useState(false)
  const [moneyFormDirty, setMoneyFormDirty] = useState(false)
  const [moneyFormPending, setMoneyFormPending] = useState(false)
  const [moneyFormGuarded, setMoneyFormGuarded] = useState(false)
  const moneyFormGuardRef = useRef(false)
  const guardMoneyForm = (guarded: boolean) => {
    moneyFormGuardRef.current = guarded
    setMoneyFormGuarded(guarded)
  }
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
  const [closeStep, setCloseStep] = useState(0)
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
  const [categoryEditId, setCategoryEditId] = useState<string | null>(null)
  const [categoryName, setCategoryName] = useState("")
  const [categoryAccount, setCategoryAccount] = useState("")
  const [categoryPending, setCategoryPending] = useState(false)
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
  const closeConfirmationRef = useRef(false)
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
  const closePeriodName = queryClient
    .getQueryData<OpenPeriod[]>(keys.openPeriods)
    ?.find((period) => period.id === closePeriod)?.name
  // Till actions use today's Qatar business date: preselect the only open
  // period that contains it, kept visible and changeable (calm-flow rule 4).
  const tillActionOpen =
    selectedActionId === "cash-movement" || selectedActionId === "cash-shift"
  const tillPeriods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
    enabled: tillActionOpen,
  })
  const tillBusinessDate = useQuery({
    queryKey: keys.transactionDate,
    queryFn: fetchTransactionDateReadiness,
    enabled: tillActionOpen,
  })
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
      selectedActionId !== "cash-shift" ||
      lifecycleLocked ||
      closePending ||
      closeStep === 2,
  })
  const validOpening = nonnegativeMoney(opening)
  const validMoveAmount = parseStaffMoney(moveAmount.trim())
  const trimmedMoveReason = moveReason.trim()
  const validCountedCash = nonnegativeMoney(counted)
  const countedValid = Boolean(validCountedCash)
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
  const showingOpenTill =
    selectedActionId === "cash-shift" &&
    !lifecycleLocked &&
    sessions.isSuccess &&
    !sessions.isFetching &&
    openSessions.length === 0
  // Drop a close-confirmation step that no longer has a till. The ref is
  // cleared from the leave and open handlers, which run outside render.
  if (showingOpenTill && closeStep === 2) setCloseStep(0)
  const showTillHistory = sessions.isError
    ? !sharedOpenSession
    : selectedActionId === "cash-shift" &&
      closeStep === 0 &&
      (!sharedOpenSession || sessions.isSuccess) &&
      (!sessions.isSuccess || visibleCashSessions.length > 0)
  const confirmingClose =
    selectedActionId === "cash-shift" &&
    closeStep === 2 &&
    !showingOpenTill &&
    !completion
  const canMove =
    selectedSessionVerified &&
    Boolean(movePeriod) &&
    Boolean(validMoveAmount) &&
    validMoveAmount !== "0.00" &&
    !validMoveAmount?.startsWith("-")
  const canClose =
    selectedSessionVerified && Boolean(closePeriod) && countedValid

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
      if (command.action === "move") {
        moveKey.rotate()
        setCompletion({
          actionId: "cash-movement",
          title: "Cash in or out saved",
          description: `${command.body.kind === "out" ? "Cash out" : "Cash in"} of ${formatQar(command.body.amount)} is recorded.`,
          document: result as Awaited<ReturnType<typeof moveCash>>,
        })
        toast.success("Cash in or out saved")
      } else if (closedSummary) {
        closeKey.rotate()
        closeConfirmationRef.current = false
        setCloseStep(0)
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
        toast.success("Till closed")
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
      if (!keepCommand) {
        attemptedTillCommand.current = null
        if (action === "close") {
          closeConfirmationRef.current = false
          setCloseStep(0)
        }
      }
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
  // Guided-task steps owned above FormSheet so a breakpoint remount of the
  // sheet subtree keeps the review position (Back still only changes step).
  const [expenseStep, setExpenseStep] = useState(0)
  const [cardStep, setCardStep] = useState(0)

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
      void queryClient.invalidateQueries({ queryKey: keys.cash })
      if (session.id && session.status === "open") {
        setSelectedSessionId(session.id)
        setHasSelectedSession(true)
      }
      closeConfirmationRef.current = false
      setOpening("0.00")
      setCounted("")
      setClosePeriod("")
      resetClosePeriodDefault()
      setCloseStep(0)
      setNoteCounts({})
      setCompletion({
        actionId: "cash-shift",
        title: "Till opened",
        description: "Cash sales now go to this till.",
        shift: "opened",
      })
      toast.success("Till opened")
    },
  })

  const validCardSettlement = (() => {
    const clearing = parseStaffMoney(cardClear)
    const bank = parseStaffMoney(cardBank)
    const fee = parseStaffMoney(cardFee)
    if (
      !cardPeriod ||
      !clearing ||
      !bank ||
      !fee ||
      clearing === "0.00" ||
      bank === "0.00" ||
      [clearing, bank, fee].some((value) => value.startsWith("-"))
    )
      return false
    return addMoney(bank, fee) === clearing
  })()

  const expenseTender = settlementsDraftTotal(expenseSettle, false)
  const expenseMoney = parseStaffMoney(expenseAmount.trim() || "0.00")
  const availableActions = useMemo(
    () =>
      MONEY_ACTIONS.filter(
        (action) =>
          (!action.requiresBooks || books) &&
          (!action.permission || can(user, action.permission))
      ),
    [books, user]
  )
  const selectedAction = availableActions.find(
    (action) => action.id === selectedActionId
  )
  const useActionSheet = Boolean(
    selectedAction &&
    !["due-queue", "cash-shift", "expense-categories"].includes(
      selectedAction.id
    )
  )
  const actionDirty =
    !completion &&
    (moneyFormDirty ||
      (selectedActionId === "cash-shift" &&
        Boolean(
          opening !== "0.00" ||
          counted ||
          (closePeriod && !closePeriodIsDefault) ||
          closeStep > 0 ||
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
          expensePeriod ||
          expenseAccount ||
          expenseCategory ||
          JSON.stringify(expenseSettle) !== JSON.stringify(EMPTY_SETTLEMENT)
        )) ||
      (selectedActionId === "card-settlement" &&
        Boolean(
          cardClear || cardBank || cardRef || cardPeriod || cardFee !== "0.00"
        )))
  useEffect(() => {
    if (selectedAction && !useActionSheet) {
      const heading = document.getElementById("selected-money-action")
      heading?.focus()
      heading?.scrollIntoView?.({ block: "start" })
    }
  }, [selectedAction, useActionSheet])
  const normalizedSearch = search.trim().toLocaleLowerCase()
  const visibleActions = availableActions.filter((action) => {
    if (!normalizedSearch) return true
    return `${action.label} ${action.description} ${action.searchTerms}`
      .toLocaleLowerCase()
      .includes(normalizedSearch)
  })
  const visibleDirections = MONEY_DIRECTIONS.filter((item) =>
    visibleActions.some((action) => action.direction === item.value)
  )
  const workspaceBusy =
    moneyFormPending ||
    lifecycleLocked ||
    openMut.isPending ||
    movePending ||
    closePending ||
    expensePending ||
    expenseUncertain ||
    categoryPending ||
    cardPending ||
    cardUncertain

  useRetainedPostingGuard(
    () =>
      moneyFormGuardRef.current ||
      lifecycleGuarded() ||
      expenseCommand.current !== null ||
      cardCommand.current !== null ||
      workspaceBusy
  )

  useEffect(() => {
    if (selectedAction || !returnFocusActionId.current) return
    const actionId = returnFocusActionId.current
    returnFocusActionId.current = null
    document.getElementById(`money-action-${actionId}`)?.focus()
  }, [selectedAction])

  const returnToActions = () => {
    if (showingOpenTill) closeConfirmationRef.current = false
    if (
      workspaceBusy ||
      moneyFormGuardRef.current ||
      lifecycleGuarded() ||
      closeConfirmationRef.current
    )
      return
    setConfirmFullPageDiscard(false)
    if (selectedAction) returnFocusActionId.current = selectedAction.id
    if (selectedSessionRemoved) setSelectedSessionId("")
    setLifecycleError(null)
    setCompletion(null)
    setMoneyFormDirty(false)
    setExpenseStep(0)
    setCardStep(0)
    setSelectedActionId(null)
  }

  const startAnother = () => {
    if (
      !selectedAction ||
      moneyFormGuardRef.current ||
      lifecycleGuarded() ||
      closeConfirmationRef.current
    )
      return
    setLifecycleError(null)
    switch (selectedAction.id) {
      case "cash-shift":
        setOpening("0.00")
        setCounted("")
        setNoteCounts({})
        setClosePeriod("")
        resetClosePeriodDefault()
        setCloseStep(0)
        break
      case "cash-movement":
        setMoveKind("in")
        setMoveAmount("")
        setMoveReason("")
        setMovePeriod("")
        resetMovePeriodDefault()
        break
      case "expense":
        setExpenseAmount("")
        setExpensePeriod("")
        setExpenseAccount("")
        setExpenseCategory("")
        setExpenseSettle(EMPTY_SETTLEMENT)
        setExpenseStep(0)
        break
      case "card-settlement":
        setCardClear("")
        setCardFee("0.00")
        setCardBank("")
        setCardRef("")
        setCardPeriod("")
        setCardStep(0)
        break
      default:
        break
    }
    setCompletion(null)
  }

  const requestFullPageLeave = () => {
    if (showingOpenTill) closeConfirmationRef.current = false
    if (
      workspaceBusy ||
      moneyFormGuardRef.current ||
      lifecycleGuarded() ||
      closeConfirmationRef.current
    )
      return
    if (actionDirty) {
      setConfirmFullPageDiscard(true)
      return
    }
    returnToActions()
  }

  const discardFullPage = () => {
    setConfirmFullPageDiscard(false)
    startAnother()
    returnToActions()
  }

  // Receipt/payment task config for the hosted MoneyForm. Mirrors the
  // MoneyForm branches below; the host owns the task above FormSheet so a
  // breakpoint keeps fields, step, key, pending dispatch and result.
  const moneyFormConfig: MoneyFormProps | null = (() => {
    if (!selectedAction) return null
    const hosted = {
      initialPartyId,
      onBusyChange: setMoneyFormPending,
      onDirtyChange: setMoneyFormDirty,
    }
    if (selectedAction.tab === "receipt") {
      return {
        ...hosted,
        title: "Take customer payment",
        historicalOperation: "customer_receipt" as const,
        description: "Take payment for a customer's unpaid invoices.",
        partyMode: "customer" as const,
        allowAllocations: true,
        allocateKind: "receivable" as const,
        submitLabel: "Save payment",
        onSubmit: (payload: MoneyFormPayload) =>
          businessAction(() => postReceipt(payload)),
      }
    }
    if (selectedAction.tab === "deposit") {
      if (selectedAction.id === "customer-deposit") {
        return {
          ...hosted,
          title: "Take customer deposit",
          historicalOperation: "customer_deposit" as const,
          description: "Record money received before a sale.",
          partyMode: "customer" as const,
          allowAllocations: true,
          allocateKind: "receivable" as const,
          submitLabel: "Save deposit",
          onSubmit: (payload: MoneyFormPayload) =>
            businessAction(() => postDeposit(payload)),
        }
      }
      return {
        ...hosted,
        title: "Refund customer deposit",
        description: "Return an unused customer deposit.",
        partyMode: "customer" as const,
        allowAllocations: false,
        submitLabel: "Save deposit refund",
        onSubmit: (payload: MoneyFormPayload) =>
          businessAction(() => postDepositRefund(payload)),
      }
    }
    if (books && selectedAction.tab === "payment") {
      return {
        ...hosted,
        title: "Pay supplier",
        historicalOperation: "supplier_payment" as const,
        description: "Pays what you owe the supplier. Stock cost is unchanged.",
        partyMode: "supplier" as const,
        allowAllocations: true,
        allocateKind: "payable" as const,
        submitLabel: "Save payment",
        onSubmit: (payload: MoneyFormPayload) =>
          businessAction(() => postPayment(payload)),
      }
    }
    if (books && selectedAction.tab === "advance") {
      if (selectedAction.id === "supplier-advance") {
        return {
          ...hosted,
          title: "Send supplier advance",
          historicalOperation: "supplier_advance" as const,
          description: "Record money paid before a purchase.",
          partyMode: "supplier" as const,
          allowAllocations: true,
          allocateKind: "payable" as const,
          submitLabel: "Save advance",
          onSubmit: (payload: MoneyFormPayload) =>
            businessAction(() => postAdvance(payload)),
        }
      }
      return {
        ...hosted,
        title: "Receive supplier advance refund",
        description: "Record an unused advance returned by a supplier.",
        partyMode: "supplier" as const,
        allowAllocations: false,
        submitLabel: "Save advance refund",
        onSubmit: (payload: MoneyFormPayload) =>
          businessAction(() => postAdvanceRefund(payload)),
      }
    }
    return null
  })()

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <WorkspaceHeader>
        <SidebarTrigger className="size-11 shrink-0 md:hidden" />
        <WorkspaceTitle className="flex-1 text-start">
          Cash &amp; payments
        </WorkspaceTitle>
        <span aria-hidden="true" className="size-11 shrink-0 md:hidden" />
      </WorkspaceHeader>
      {!selectedAction || useActionSheet ? (
        <section
          aria-label="Money actions"
          className="@container/money-actions flex w-full min-w-0 flex-col gap-6"
        >
          <div className="flex min-w-0 flex-col gap-4 @3xl/money-actions:flex-row @3xl/money-actions:items-center">
            <Field className="min-w-0 flex-1">
              <FieldLabel htmlFor="money-action-search" className="sr-only">
                Search money actions
              </FieldLabel>
              <SearchField
                id="money-action-search"
                type="search"
                value={search}
                onValueChange={setSearch}
                placeholder="Search money actions…"
                clearLabel="Clear money action search"
              />
            </Field>
          </div>
          <div aria-live="polite" className="flex flex-col gap-6">
            {visibleActions.length > 0 ? (
              visibleDirections.map((item) => {
                const actions = visibleActions.filter(
                  (action) => action.direction === item.value
                )
                return (
                  <section
                    key={item.value}
                    aria-labelledby={`money-${item.value}-heading`}
                    className="p-3 sm:p-4"
                  >
                    <header className="mb-2">
                      <SectionTitle id={`money-${item.value}-heading`}>
                        <bdi>{item.label}</bdi>
                      </SectionTitle>
                    </header>
                    <RecordPanel variant="muted" className="overflow-visible">
                      <ItemGroup role="list">
                        {actions.map((action) => (
                          <div key={action.id} role="listitem">
                            <Item
                              id={`money-action-${action.id}`}
                              render={
                                <button
                                  type="button"
                                  disabled={workspaceBusy || moneyFormGuarded}
                                />
                              }
                              className="flex-nowrap text-start hover:bg-muted focus-visible:bg-muted"
                              onClick={() => {
                                if (
                                  !workspaceBusy &&
                                  !moneyFormGuardRef.current &&
                                  !lifecycleGuarded()
                                )
                                  setSelectedActionId(action.id)
                              }}
                            >
                              <ItemMedia variant="action-icon">
                                <HugeiconsIcon
                                  icon={action.icon}
                                  aria-hidden="true"
                                />
                              </ItemMedia>
                              <ItemContent className="min-w-0">
                                <ItemTitle variant="multiline">
                                  <bdi>{action.label}</bdi>
                                </ItemTitle>
                                <ItemDescription variant="multiline">
                                  <bdi>{action.description}</bdi>
                                </ItemDescription>
                              </ItemContent>
                              <ItemActions className="shrink-0">
                                <HugeiconsIcon
                                  icon={ArrowRight01Icon}
                                  size={16}
                                  className="text-muted-foreground rtl:rotate-180"
                                  aria-hidden="true"
                                />
                              </ItemActions>
                            </Item>
                          </div>
                        ))}
                      </ItemGroup>
                    </RecordPanel>
                  </section>
                )
              })
            ) : (
              <Empty className="min-h-64">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <HugeiconsIcon icon={Search01Icon} aria-hidden="true" />
                  </EmptyMedia>
                  <EmptyTitle role="heading" aria-level={2}>
                    No matching money actions
                  </EmptyTitle>
                  <EmptyDescription>
                    Try a customer, supplier, till, expense, or card term.
                    Actions outside your role are not shown.
                  </EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setSearch("")}
                  >
                    Clear search
                  </Button>
                </EmptyContent>
              </Empty>
            )}
          </div>
        </section>
      ) : null}
      {selectedAction ? (
        <MoneyActionSurface
          sheet={useActionSheet}
          stepFooter={selectedAction.tab !== "cash"}
          title={selectedAction.label}
          description={selectedAction.description}
          pending={workspaceBusy || moneyFormGuarded}
          dirty={actionDirty}
          discardOpen={confirmFullPageDiscard}
          onKeepEditing={() => setConfirmFullPageDiscard(false)}
          onConfirmDiscard={discardFullPage}
          onClose={returnToActions}
          onDiscard={startAnother}
          onGuardChange={guardMoneyForm}
          moneyTask={
            moneyFormConfig
              ? { ...moneyFormConfig, hostKey: selectedAction.id }
              : null
          }
        >
          <section
            aria-labelledby={
              useActionSheet ? undefined : "selected-money-action"
            }
            className="flex max-w-5xl flex-1 flex-col gap-6"
          >
            {!useActionSheet ? (
              <header className="flex items-center gap-3">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label="Back to Cash & payments"
                  className="size-12 shrink-0 [&_svg]:size-6"
                  disabled={workspaceBusy || confirmingClose}
                  onClick={requestFullPageLeave}
                >
                  <HugeiconsIcon
                    icon={ArrowLeft01Icon}
                    className="rtl:rotate-180"
                    aria-hidden="true"
                  />
                </Button>
                <div>
                  <SectionTitle
                    id="selected-money-action"
                    tabIndex={-1}
                    className="outline-none"
                  >
                    <bdi>{selectedAction.label}</bdi>
                  </SectionTitle>
                </div>
              </header>
            ) : null}
            {completion?.actionId === selectedAction.id ? (
              completion.actionId === "cash-shift" ? (
                <CashShiftSuccess
                  title={completion.title}
                  description={completion.description}
                  outcome={completion.shift === "closed" ? "closed" : "opened"}
                  tillClose={
                    completion.shift === "closed"
                      ? completion.tillClose
                      : undefined
                  }
                  nextLabel={
                    completion.shift === "opened" && newSale
                      ? "New sale"
                      : "Back to Cash & payments"
                  }
                  onNext={() => {
                    if (completion.shift === "opened" && newSale)
                      newSale.openSale()
                    else returnToActions()
                  }}
                  onPrint={() => window.print()}
                />
              ) : (
                <MoneyActionCompletion
                  title={completion.title}
                  description={completion.description}
                  document={completion.document}
                  onStartAnother={startAnother}
                />
              )
            ) : (
              <>
                {selectedAction.tab === "receipt" ? (
                  <MoneyForm
                    initialPartyId={initialPartyId}
                    title="Take customer payment"
                    historicalOperation="customer_receipt"
                    description="Take payment for a customer's unpaid invoices."
                    partyMode="customer"
                    allowAllocations
                    allocateKind="receivable"
                    submitLabel="Save payment"
                    onSubmit={(payload) =>
                      businessAction(() => postReceipt(payload))
                    }
                    onBusyChange={setMoneyFormPending}
                    onDirtyChange={setMoneyFormDirty}
                  />
                ) : null}
                {selectedAction.tab === "deposit" ? (
                  selectedAction.id === "customer-deposit" ? (
                    <MoneyForm
                      initialPartyId={initialPartyId}
                      title="Take customer deposit"
                      historicalOperation="customer_deposit"
                      description="Record money received before a sale."
                      partyMode="customer"
                      allowAllocations
                      allocateKind="receivable"
                      submitLabel="Save deposit"
                      onSubmit={(payload) =>
                        businessAction(() => postDeposit(payload))
                      }
                      onBusyChange={setMoneyFormPending}
                      onDirtyChange={setMoneyFormDirty}
                    />
                  ) : (
                    <MoneyForm
                      initialPartyId={initialPartyId}
                      title="Refund customer deposit"
                      description="Return an unused customer deposit."
                      partyMode="customer"
                      allowAllocations={false}
                      submitLabel="Save deposit refund"
                      onSubmit={(payload) =>
                        businessAction(() => postDepositRefund(payload))
                      }
                      onBusyChange={setMoneyFormPending}
                      onDirtyChange={setMoneyFormDirty}
                    />
                  )
                ) : null}
                {books && selectedAction.tab === "payment" ? (
                  <MoneyForm
                    initialPartyId={initialPartyId}
                    title="Pay supplier"
                    historicalOperation="supplier_payment"
                    description="Pays what you owe the supplier. Stock cost is unchanged."
                    partyMode="supplier"
                    allowAllocations
                    allocateKind="payable"
                    submitLabel="Save payment"
                    onSubmit={(payload) =>
                      businessAction(() => postPayment(payload))
                    }
                    onBusyChange={setMoneyFormPending}
                    onDirtyChange={setMoneyFormDirty}
                  />
                ) : null}
                {books && selectedAction.tab === "advance" ? (
                  selectedAction.id === "supplier-advance" ? (
                    <MoneyForm
                      initialPartyId={initialPartyId}
                      title="Send supplier advance"
                      historicalOperation="supplier_advance"
                      description="Record money paid before a purchase."
                      partyMode="supplier"
                      allowAllocations
                      allocateKind="payable"
                      submitLabel="Save advance"
                      onSubmit={(payload) =>
                        businessAction(() => postAdvance(payload))
                      }
                      onBusyChange={setMoneyFormPending}
                      onDirtyChange={setMoneyFormDirty}
                    />
                  ) : (
                    <MoneyForm
                      initialPartyId={initialPartyId}
                      title="Receive supplier advance refund"
                      description="Record an unused advance returned by a supplier."
                      partyMode="supplier"
                      allowAllocations={false}
                      submitLabel="Save advance refund"
                      onSubmit={(payload) =>
                        businessAction(() => postAdvanceRefund(payload))
                      }
                      onBusyChange={setMoneyFormPending}
                      onDirtyChange={setMoneyFormDirty}
                    />
                  )
                ) : null}
                {selectedAction.tab === "cash" ? (
                  <div className="flex flex-col gap-4">
                    {sharedOpenSession ? (
                      <QueryGate
                        isPending={sessions.isPending}
                        error={sessions.error}
                        onRetry={() => void sessions.refetch()}
                        isRetrying={sessions.isFetching}
                      >
                        <>
                          <Alert role="status" layout="stacked">
                            <AlertTitle>Till is open</AlertTitle>
                            <AlertDescription>
                              Till open since{" "}
                              {formatQatar(sharedOpenSession.opened_at)} (Qatar
                              time). Your cash sales go to this till. The owner
                              or an accountant closes it.
                            </AlertDescription>
                            <Button
                              type="button"
                              onClick={() => newSale?.openSale()}
                              disabled={!newSale}
                            >
                              New sale
                            </Button>
                          </Alert>
                          {selectedAction.id === "cash-movement" ? (
                            <p className="text-sm text-muted-foreground">
                              Cash in and cash out on this till is handled by
                              the owner or an accountant.
                            </p>
                          ) : null}
                        </>
                      </QueryGate>
                    ) : null}
                    {!sharedOpenSession &&
                    (openSessions.length > 0 || selectedSessionId) ? (
                      <Field>
                        <FieldLabel htmlFor="lifecycle-session">
                          Which till
                        </FieldLabel>
                        <NativeSelect
                          id="lifecycle-session"
                          className="w-full min-w-0"
                          dir="ltr"
                          value={selectedSessionId}
                          disabled={
                            lifecycleLocked ||
                            confirmingClose ||
                            !sessions.isSuccess ||
                            sessions.isFetching
                          }
                          aria-describedby="lifecycle-session-hint"
                          onChange={(event) => {
                            if (
                              lifecycleGuarded() ||
                              closeConfirmationRef.current ||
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
                              if (closeStep > 1) setCloseStep(1)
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
                              <NativeSelectOption
                                key={session.id}
                                value={session.id}
                              >
                                {shared > 1
                                  ? `Opened ${when} (${index + 1})`
                                  : `Opened ${when}`}
                              </NativeSelectOption>
                            )
                          })}
                        </NativeSelect>
                        <p
                          id="lifecycle-session-hint"
                          className="text-sm text-muted-foreground"
                        >
                          {lifecycleLocked
                            ? "This action stays on the till you chose."
                            : sessions.isFetching
                              ? "Loading open tills. Your chosen till is kept; wait before the next cash action."
                              : !sessions.isSuccess
                                ? "The till list is unavailable. Your chosen till is kept; try again before the next cash action."
                                : selectedSessionId && !openSession
                                  ? "This till is no longer open. Choose another till before the next cash action."
                                  : !selectedSessionId
                                    ? "Choose the till to check, add or remove cash, or close."
                                    : "Checking the count, cash in or out, and closing all use this till."}
                        </p>
                      </Field>
                    ) : null}
                    {lifecycleError && !confirmingClose ? (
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
                    ) : null}
                    {/* Till history belongs to the till page; it steps aside
                        while a close is under way (the step shows the live
                        count) and on Cash in or out, where the form leads. A
                        failed till list still shows here with its retry. */}
                    {showTillHistory ? (
                      <div className="order-last">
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
                                  <StatusBadge value={row.status} />
                                ),
                              },
                              {
                                id: "open",
                                header: "Start cash",
                                cell: (row) => (
                                  <MoneyText value={row.opening_cash} />
                                ),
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
                      </div>
                    ) : null}
                    {selectedSessionVerified &&
                    canManageSelectedSession &&
                    !(selectedAction.id === "cash-shift" && closeStep > 0) ? (
                      <TillSummaryDisclosure
                        collapsed={selectedAction.id === "cash-movement"}
                      >
                        <QueryGate
                          isPending={reconciliation.isPending}
                          error={reconciliation.error}
                          onRetry={() => void reconciliation.refetch()}
                          isRetrying={reconciliation.isFetching}
                        >
                          {reconciliation.data ? (
                            <RecordPanel
                              aria-labelledby="daily-reconciliation-heading"
                              render={<section />}
                              padding="default"
                            >
                              <SectionTitle
                                id="daily-reconciliation-heading"
                                level={3}
                                size="sm"
                              >
                                Daily cash check
                              </SectionTitle>
                              <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                                {[
                                  [
                                    "Starting cash",
                                    reconciliation.data.opening_cash,
                                  ],
                                  [
                                    "Cash put in",
                                    reconciliation.data.cash_movements_in,
                                  ],
                                  [
                                    "Cash taken out",
                                    reconciliation.data.cash_movements_out,
                                  ],
                                  [
                                    "Cash received",
                                    reconciliation.data.cash_settlements_in,
                                  ],
                                  [
                                    "Cash paid out",
                                    reconciliation.data.cash_settlements_out,
                                  ],
                                  [
                                    "Should be in the till",
                                    reconciliation.data.expected_cash,
                                  ],
                                ].map(([label, value]) => (
                                  <RecordPanel
                                    key={label}
                                    variant="muted"
                                    padding="sm"
                                  >
                                    <dt className="text-xs text-muted-foreground">
                                      {label}
                                    </dt>
                                    <dd className="mt-1 font-medium">
                                      <MoneyText value={value} />
                                    </dd>
                                  </RecordPanel>
                                ))}
                              </dl>
                              <section
                                className="mt-4 border-t pt-4"
                                aria-label="Card money waiting for the bank"
                              >
                                <div>
                                  <h4 className="text-sm font-medium">
                                    Shop-wide card totals
                                  </h4>
                                  <p className="mt-1 text-xs text-muted-foreground">
                                    Shop-wide card totals for the whole shop,
                                    separate from this till. Card payments are
                                    not cash in this drawer.
                                  </p>
                                </div>
                                <dl className="mt-3 grid gap-3 sm:grid-cols-3">
                                  {[
                                    [
                                      "Collected",
                                      reconciliation.data.card_collected,
                                    ],
                                    [
                                      "Paid out",
                                      reconciliation.data.card_settled,
                                    ],
                                    [
                                      "Waiting for the bank",
                                      reconciliation.data.card_outstanding,
                                    ],
                                  ].map(([label, amount]) => (
                                    <RecordPanel
                                      key={label as string}
                                      variant="muted"
                                      padding="sm"
                                    >
                                      <dt className="text-xs text-muted-foreground">
                                        {label as string}
                                      </dt>
                                      <dd className="mt-1 font-medium">
                                        {(
                                          amount as typeof reconciliation.data.card_collected
                                        ).amount ? (
                                          <MoneyText
                                            value={
                                              (
                                                amount as typeof reconciliation.data.card_collected
                                              ).amount!
                                            }
                                          />
                                        ) : (
                                          <Badge variant="outline">
                                            {plainAvailability(
                                              (
                                                amount as typeof reconciliation.data.card_collected
                                              ).status
                                            )}
                                          </Badge>
                                        )}
                                      </dd>
                                    </RecordPanel>
                                  ))}
                                </dl>
                              </section>
                              {reconciliation.data.sources.length > 0 ? (
                                <div className="mt-4 border-t pt-4">
                                  <h4 className="mb-2 text-sm font-medium">
                                    Records in this till
                                  </h4>
                                  <RecordsTable
                                    rows={reconciliation.data.sources.map(
                                      (row, index) => ({
                                        ...row,
                                        id: `${row.document_id}-${row.method}-${row.direction}-${index}`,
                                      })
                                    )}
                                    emptyTitle="Nothing recorded yet"
                                    emptyDescription="Nothing has been recorded in this till yet."
                                    columns={[
                                      {
                                        id: "document",
                                        header: "Document",
                                        cell: (row) => (
                                          <a
                                            href={`/documents/${row.document_id}`}
                                            className="underline underline-offset-4"
                                          >
                                            {row.doc_number}
                                          </a>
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
                                        cell: (row) =>
                                          plainDirection(row.direction),
                                      },
                                      {
                                        id: "amount",
                                        header: "Amount",
                                        cell: (row) => (
                                          <MoneyText value={row.amount} />
                                        ),
                                      },
                                    ]}
                                  />
                                </div>
                              ) : null}
                              {reconciliation.data.card_sources.length > 0 ? (
                                <div className="mt-4 border-t pt-4">
                                  <h4 className="mb-2 text-sm font-medium">
                                    Card payments, whole shop
                                  </h4>
                                  <RecordsTable
                                    rows={reconciliation.data.card_sources.map(
                                      (row, index) => ({
                                        ...row,
                                        id: `${row.document_id}-${row.direction}-${index}`,
                                      })
                                    )}
                                    emptyTitle="No card payments yet"
                                    emptyDescription="No card payouts have been recorded yet."
                                    columns={[
                                      {
                                        id: "document",
                                        header: "Document",
                                        cell: (row) => (
                                          <a
                                            href={`/documents/${row.document_id}`}
                                            className="underline underline-offset-4"
                                          >
                                            {row.doc_number}
                                          </a>
                                        ),
                                      },
                                      {
                                        id: "direction",
                                        header: "Direction",
                                        cell: (row) =>
                                          plainDirection(row.direction),
                                      },
                                      {
                                        id: "amount",
                                        header: "Amount",
                                        cell: (row) => (
                                          <MoneyText value={row.amount} />
                                        ),
                                      },
                                    ]}
                                  />
                                </div>
                              ) : null}
                            </RecordPanel>
                          ) : null}
                        </QueryGate>
                      </TillSummaryDisclosure>
                    ) : null}
                    {!sharedOpenSession &&
                    (sessions.isSuccess || lifecycleLocked) ? (
                      !lifecycleLocked &&
                      sessions.isSuccess &&
                      !sessions.isFetching &&
                      openSessions.length === 0 ? (
                        selectedAction.id === "cash-movement" ? (
                          <Alert>
                            <AlertTitle>Open the till first</AlertTitle>
                            <AlertDescription>
                              Cash in and cash out must go through an open till.
                            </AlertDescription>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => setSelectedActionId("cash-shift")}
                            >
                              Go to till
                            </Button>
                          </Alert>
                        ) : (
                          <section className="flex max-w-[40rem] flex-1 flex-col gap-4">
                            <header className="flex flex-col gap-1">
                              <SectionTitle>Open till</SectionTitle>
                              <p className="text-sm text-muted-foreground">
                                Enter the cash already in the drawer.
                              </p>
                            </header>
                            <Field
                              data-invalid={
                                opening.trim() && !validOpening
                                  ? true
                                  : undefined
                              }
                            >
                              <FieldLabel htmlFor="till-open">
                                Starting cash
                              </FieldLabel>
                              <Input
                                id="till-open"
                                value={opening}
                                onChange={(event) =>
                                  setOpening(event.target.value)
                                }
                                inputMode="decimal"
                                autoComplete="off"
                                aria-describedby="till-open-hint"
                              />
                              <FieldDescription id="till-open-hint">
                                Amount in QAR. Zero is allowed.
                              </FieldDescription>
                              {opening.trim() && !validOpening ? (
                                <FieldError>
                                  Enter the starting cash in QAR, 0 or more.
                                </FieldError>
                              ) : null}
                            </Field>
                            <Button
                              type="button"
                              disabled={openMut.isPending || !validOpening}
                              onClick={() => {
                                if (!validOpening || openMut.isPending) return
                                openMut.mutate()
                              }}
                            >
                              {openMut.isPending ? (
                                <>
                                  <Spinner data-icon="inline-start" />
                                  Opening…
                                </>
                              ) : (
                                "Open till"
                              )}
                            </Button>
                            {openMut.error ? (
                              <p
                                role="alert"
                                className="text-sm text-destructive"
                              >
                                {openMut.error instanceof Error
                                  ? openMut.error.message
                                  : GENERIC_FAILURE_MESSAGE}
                              </p>
                            ) : null}
                          </section>
                        )
                      ) : selectedAction.id === "cash-movement" ? (
                        <section className="flex max-w-[40rem] flex-1 flex-col gap-4">
                          <header className="flex flex-col gap-1">
                            <SectionTitle>Cash in or out</SectionTitle>
                            <p className="text-sm text-muted-foreground">
                              Put cash into the till or take cash out. Add a
                              reason if it should be on the record.
                            </p>
                          </header>
                          <FieldGroup
                            density="compact"
                            layout="responsive-two-column"
                          >
                            <Field>
                              <FieldLabel id="move-kind-label">
                                Cash in or out
                              </FieldLabel>
                              <ToggleGroup
                                variant="outline"
                                disabled={lifecycleLocked}
                                aria-labelledby="move-kind-label"
                                value={[moveKind]}
                                onValueChange={(next) => {
                                  const selected =
                                    next.find((value) => value !== moveKind) ??
                                    next[0]
                                  if (selected && !lifecycleGuarded())
                                    setMoveKind(selected)
                                }}
                              >
                                <ToggleGroupItem value="in">
                                  Cash in
                                </ToggleGroupItem>
                                <ToggleGroupItem value="out">
                                  Cash out
                                </ToggleGroupItem>
                              </ToggleGroup>
                            </Field>
                            <Field>
                              <FieldLabel htmlFor="move-amt">Amount</FieldLabel>
                              <Input
                                id="move-amt"
                                value={moveAmount}
                                disabled={lifecycleLocked}
                                onChange={(event) => {
                                  if (!lifecycleGuarded())
                                    setMoveAmount(event.target.value)
                                }}
                                inputMode="decimal"
                                autoComplete="off"
                                aria-describedby="move-amt-hint"
                              />
                              <FieldDescription id="move-amt-hint">
                                Amount in QAR.
                              </FieldDescription>
                            </Field>
                            <Field>
                              <FieldLabel htmlFor="move-reason">
                                Reason
                              </FieldLabel>
                              <Input
                                id="move-reason"
                                value={moveReason}
                                disabled={lifecycleLocked}
                                onChange={(event) => {
                                  if (!lifecycleGuarded())
                                    setMoveReason(event.target.value)
                                }}
                                autoComplete="off"
                              />
                              <FieldDescription>
                                Optional. Saved with this entry.
                              </FieldDescription>
                            </Field>
                            <fieldset disabled={lifecycleLocked}>
                              <PeriodField
                                id="move-period"
                                value={movePeriod}
                                onChange={(period) => {
                                  if (lifecycleGuarded()) return
                                  markMovePeriodTouched()
                                  setMovePeriod(period)
                                }}
                              />
                            </fieldset>
                          </FieldGroup>
                          <PostingReview
                            items={[
                              {
                                label: "Type",
                                value:
                                  moveKind === "in" ? "Cash in" : "Cash out",
                              },
                              {
                                label: "Amount",
                                value: validMoveAmount ? (
                                  <MoneyText value={validMoveAmount} />
                                ) : (
                                  "Enter an amount"
                                ),
                              },
                              ...(trimmedMoveReason
                                ? [
                                    {
                                      label: "Reason",
                                      value: trimmedMoveReason,
                                    },
                                  ]
                                : []),
                            ]}
                            warning={
                              !movePeriod ||
                              !parseStaffMoney(moveAmount.trim() || "") ? (
                                <p className="text-sm text-muted-foreground">
                                  {!movePeriod
                                    ? "Choose an open accounting period before saving. "
                                    : null}
                                  {!parseStaffMoney(moveAmount.trim() || "")
                                    ? "Enter a valid amount in QAR."
                                    : null}
                                </p>
                              ) : undefined
                            }
                          />
                          <Button
                            type="button"
                            variant="outline"
                            disabled={
                              movePending || (!lifecycleLocked && !canMove)
                            }
                            onClick={() => void postTillCommand("move")}
                          >
                            {movePending ? (
                              <>
                                <Spinner data-icon="inline-start" />
                                Saving…
                              </>
                            ) : (
                              "Save cash in or out"
                            )}
                          </Button>
                        </section>
                      ) : (
                        <CloseTillFlow
                          counted={counted}
                          onCountedChange={(value) => {
                            if (
                              !lifecycleGuarded() &&
                              !closeConfirmationRef.current
                            )
                              setCounted(value)
                          }}
                          noteCounts={noteCounts}
                          onNoteCountsChange={(next) => {
                            if (
                              lifecycleGuarded() ||
                              closeConfirmationRef.current
                            )
                              return
                            setNoteCounts(next)
                            const total = noteTotal(next)
                            if (total) setCounted(total)
                          }}
                          closePeriod={closePeriod}
                          onClosePeriodChange={(period) => {
                            if (
                              lifecycleGuarded() ||
                              closeConfirmationRef.current
                            )
                              return
                            markClosePeriodTouched()
                            setClosePeriod(period)
                          }}
                          closeStep={closeStep}
                          onCloseStepChange={(step) => {
                            closeConfirmationRef.current = step === 2
                            setCloseStep(step)
                          }}
                          closePeriodName={closePeriodName}
                          reconciliation={reconciliation.data}
                          expectedCash={expectedCash}
                          countedCash={validCountedCash}
                          difference={countedDifference}
                          countedValid={countedValid}
                          reviewReady={reviewReady}
                          reviewHint={reviewHint}
                          canClose={canClose}
                          closePending={closePending}
                          lifecycleLocked={lifecycleLocked}
                          lifecycleError={
                            confirmingClose ? lifecycleError : null
                          }
                          showExpectedRetry={
                            selectedSessionVerified &&
                            !reconciliation.isPending &&
                            !reconciliation.data
                          }
                          onClose={() => void postTillCommand("close")}
                          onRetryExpected={() => void reconciliation.refetch()}
                        />
                      )
                    ) : null}
                  </div>
                ) : null}
                {selectedAction.tab === "dues" ? (
                  <section className="flex flex-col gap-4">
                    <div>
                      <ToggleGroup
                        aria-label="Due queue kind"
                        value={[dueKind]}
                        onValueChange={(values) => {
                          const value = values[0]
                          if (
                            value === "receivable" ||
                            (books && value === "payable")
                          )
                            setDueKind(value)
                        }}
                      >
                        <ToggleGroupItem value="receivable">
                          Customer due
                        </ToggleGroupItem>
                        {books ? (
                          <ToggleGroupItem value="payable">
                            Supplier due
                          </ToggleGroupItem>
                        ) : null}
                      </ToggleGroup>
                    </div>
                    <QueryGate isPending={dues.isPending} error={dues.error}>
                      <RecordsTable
                        rows={(dues.data ?? []).map((row) => ({
                          ...row,
                          id: row.document_id,
                        }))}
                        emptyTitle="Nothing due"
                        emptyDescription="There are no unpaid invoices or purchases in this list."
                        columns={[
                          {
                            id: "document",
                            header: "Document",
                            cell: (row) => (
                              <a
                                href={`/documents/${row.document_id}`}
                                className="underline underline-offset-4"
                              >
                                {row.doc_number}
                              </a>
                            ),
                          },
                          {
                            id: "open",
                            header: "Still owed",
                            width: "money",
                            numeric: true,
                            cell: (row) => (
                              <MoneyText value={row.open_amount} />
                            ),
                          },
                          {
                            id: "party",
                            header:
                              dueKind === "receivable"
                                ? "Customer"
                                : "Supplier",
                            cell: (row) => row.party_name,
                          },
                          {
                            id: "status",
                            header: "Status",
                            kind: "status",
                            cell: (row) => (
                              <StatusBadge
                                value={row.due_status.replaceAll("_", " ")}
                              />
                            ),
                          },
                          {
                            id: "due",
                            header: "Due",
                            cell: (row) => row.due_on ?? "Unavailable",
                          },
                        ]}
                      />
                    </QueryGate>
                  </section>
                ) : null}
                {books && selectedAction.tab === "categories" ? (
                  <section className="flex flex-col gap-6">
                    <div className="flex max-w-[40rem] flex-col gap-4">
                      <SectionTitle level={3} size="sm">
                        {categoryEditId ? "Edit category" : "New category"}
                      </SectionTitle>
                      <FieldGroup
                        density="compact"
                        layout="responsive-two-column"
                      >
                        <Field>
                          <FieldLabel htmlFor="category-name">Name</FieldLabel>
                          <Input
                            id="category-name"
                            value={categoryName}
                            onChange={(event) =>
                              setCategoryName(event.target.value)
                            }
                            autoComplete="off"
                          />
                        </Field>
                        <AccountField
                          id="category-account"
                          label="Expense account"
                          value={categoryAccount}
                          onChange={setCategoryAccount}
                          manualOnly
                          filter={(account) =>
                            account.is_active &&
                            account.nature === "expense" &&
                            [
                              "operating_expense",
                              "operating_expenses",
                            ].includes(account.report_group) &&
                            !account.is_control
                          }
                        />
                      </FieldGroup>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          disabled={
                            categoryPending ||
                            !categoryName.trim() ||
                            !categoryAccount
                          }
                          onClick={async () => {
                            setCategoryPending(true)
                            try {
                              if (categoryEditId) {
                                await businessAction(() =>
                                  updateExpenseCategory(categoryEditId, {
                                    name: categoryName.trim(),
                                    account_id: categoryAccount,
                                  })
                                )
                                toast.success("Expense category updated")
                              } else {
                                await businessAction(() =>
                                  createExpenseCategory({
                                    name: categoryName.trim(),
                                    account_id: categoryAccount,
                                  })
                                )
                                toast.success("Expense category created")
                              }
                              setCategoryEditId(null)
                              setCategoryName("")
                              setCategoryAccount("")
                              await queryClient.invalidateQueries({
                                queryKey: keys.expenseCategories,
                              })
                            } catch (error) {
                              toast.error(
                                error instanceof Error
                                  ? error.message
                                  : "Category save failed"
                              )
                            } finally {
                              setCategoryPending(false)
                            }
                          }}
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
                        {categoryEditId ? (
                          <Button
                            type="button"
                            variant="outline"
                            disabled={categoryPending}
                            onClick={() => {
                              setCategoryEditId(null)
                              setCategoryName("")
                              setCategoryAccount("")
                            }}
                          >
                            Cancel edit
                          </Button>
                        ) : null}
                      </div>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      Changes apply to future expenses. Saved expenses stay
                      unchanged.
                    </p>
                    <QueryGate
                      isPending={categories.isPending}
                      error={categories.error}
                    >
                      <RecordsTable
                        rows={categories.data ?? []}
                        emptyTitle="No expense categories"
                        emptyDescription="Create a category to make expense entry faster and consistent."
                        columns={[
                          {
                            id: "name",
                            header: "Category",
                            cell: (row) => row.name,
                          },
                          {
                            id: "account",
                            header: "Account",
                            cell: (row) =>
                              `${row.account_code} ${row.account_name}`,
                          },
                          {
                            id: "status",
                            header: "Status",
                            kind: "status",
                            cell: (row) => (
                              <StatusBadge
                                value={row.is_active ? "active" : "inactive"}
                              />
                            ),
                          },
                          {
                            id: "actions",
                            header: "Actions",
                            kind: "actions",
                            cell: (row) => (
                              <div className="flex flex-wrap gap-2">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={categoryPending}
                                  onClick={() => {
                                    setCategoryEditId(row.id)
                                    setCategoryName(row.name)
                                    setCategoryAccount(row.account_id)
                                  }}
                                >
                                  Edit
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={categoryPending}
                                  onClick={async () => {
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
                                          ? "Expense category deactivated"
                                          : "Expense category activated"
                                      )
                                    } catch (error) {
                                      toast.error(
                                        error instanceof Error
                                          ? error.message
                                          : "Category status update failed"
                                      )
                                    } finally {
                                      setCategoryPending(false)
                                    }
                                  }}
                                >
                                  {row.is_active ? "Deactivate" : "Activate"}
                                </Button>
                              </div>
                            ),
                          },
                        ]}
                      />
                    </QueryGate>
                  </section>
                ) : null}
                {books && selectedAction.tab === "expense" ? (
                  <section className="flex max-w-[40rem] flex-1 flex-col gap-4">
                    <StepFlow
                      key={expenseKey.key}
                      fill
                      step={expenseStep}
                      onStepChange={setExpenseStep}
                      finalAction={
                        <Button
                          type="button"
                          disabled={expensePending}
                          onClick={async () => {
                            if (expensePending) return
                            const retrying = expenseCommand.current !== null
                            const command = expenseCommand.current ?? {
                              idempotency_key: expenseKey.key,
                              period_id: expensePeriod,
                              amount:
                                parseStaffMoney(expenseAmount) ?? expenseAmount,
                              category_id: expenseCategory || null,
                              account_id: expenseAccount || null,
                              settlements: buildSettlements(
                                expenseSettle,
                                false
                              ),
                            }
                            expenseCommand.current = command
                            setExpensePending(true)
                            try {
                              const document = await businessAction(() =>
                                postExpense(command)
                              )
                              if (!document?.id || !document.doc_number)
                                throw new Error(UNCERTAIN_OUTCOME_MESSAGE)
                              expenseCommand.current = null
                              setExpenseUncertain(false)
                              expenseKey.rotate()
                              setExpenseStep(0)
                              setCompletion({
                                actionId: "expense",
                                title: "Expense saved",
                                description:
                                  "The expense is saved and counted in your books.",
                                document,
                              })
                              toast.success("Expense saved")
                              void refreshAfterPosting(queryClient).then(
                                (refreshed) => {
                                  if (!refreshed)
                                    toast.warning(
                                      "Expense saved. Reload the page to see the latest details."
                                    )
                                }
                              )
                            } catch (error) {
                              const keepCommand =
                                retrying || !isDefiniteRejection(error)
                              setExpenseUncertain(keepCommand)
                              if (!keepCommand) {
                                expenseCommand.current = null
                                expenseKey.rotate()
                              }
                              toast.error(
                                error instanceof Error
                                  ? error.message
                                  : GENERIC_FAILURE_MESSAGE
                              )
                            } finally {
                              setExpensePending(false)
                            }
                          }}
                        >
                          {expensePending ? (
                            <>
                              <Spinner data-icon="inline-start" />
                              Saving…
                            </>
                          ) : expenseUncertain ? (
                            "Try again"
                          ) : (
                            "Save expense"
                          )}
                        </Button>
                      }
                      pending={expensePending || expenseUncertain}
                      steps={[
                        {
                          title: "Expense details",
                          description:
                            "Choose the accounting period, expense account and amount.",
                          valid:
                            expenseUncertain ||
                            Boolean(
                              expensePeriod &&
                              expenseAccount &&
                              expenseMoney &&
                              expenseMoney !== "0.00" &&
                              !expenseMoney.startsWith("-")
                            ),
                          hint: "Choose an accounting period and expense account, and enter an amount above zero.",
                        },
                        {
                          title: "Expense payment",
                          description: "Record the payment for this expense.",
                          valid:
                            expenseUncertain ||
                            Boolean(
                              hasValidSettlements(expenseSettle, false) &&
                              expenseMoney === expenseTender
                            ),
                          hint: "Enter valid payment details matching the expense amount.",
                        },
                        {
                          title: "Review expense",
                          description:
                            "Check the expense and payment before saving.",
                        },
                      ]}
                    >
                      <StepPanel step={0}>
                        <FieldGroup
                          density="compact"
                          layout="responsive-two-column"
                        >
                          <PeriodField
                            id="ex-period"
                            value={expensePeriod}
                            onChange={setExpensePeriod}
                          />
                          <Field>
                            <FieldLabel htmlFor="ex-amt">Amount</FieldLabel>
                            <Input
                              id="ex-amt"
                              value={expenseAmount}
                              onChange={(event) =>
                                setExpenseAmount(event.target.value)
                              }
                              autoComplete="off"
                            />
                          </Field>
                        </FieldGroup>
                        <Field>
                          <FieldLabel htmlFor="ex-category">
                            Expense category
                          </FieldLabel>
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
                              if (category)
                                setExpenseAccount(category.account_id)
                            }}
                          >
                            <NativeSelectOption value="">
                              Manual account / uncategorized
                            </NativeSelectOption>
                            {(categories.data ?? [])
                              .filter((category) => category.is_active)
                              .map((category) => (
                                <NativeSelectOption
                                  key={category.id}
                                  value={category.id}
                                >
                                  {category.name} · {category.account_code}{" "}
                                  {category.account_name}
                                </NativeSelectOption>
                              ))}
                          </NativeSelect>
                          <p className="text-xs text-muted-foreground">
                            Saved expenses keep their category and account even
                            if you change them later.
                          </p>
                        </Field>
                        <AccountField
                          id="ex-account"
                          label="Expense account"
                          value={expenseAccount}
                          onChange={(value) => {
                            setExpenseAccount(value)
                            if (
                              expenseCategory &&
                              categories.data?.find(
                                (item) => item.id === expenseCategory
                              )?.account_id !== value
                            ) {
                              setExpenseCategory("")
                            }
                          }}
                          filter={(account) =>
                            account.nature === "expense" &&
                            [
                              "operating_expense",
                              "operating_expenses",
                            ].includes(account.report_group) &&
                            !account.is_control
                          }
                        />
                      </StepPanel>
                      <StepPanel step={1}>
                        <SettlementFields
                          value={expenseSettle}
                          onChange={setExpenseSettle}
                          allowOnAccount={false}
                          showCashSession
                        />
                      </StepPanel>
                      <StepPanel step={2}>
                        <PostingReview
                          items={[
                            {
                              label: "Amount",
                              value: expenseMoney ? (
                                <MoneyText value={expenseMoney} />
                              ) : (
                                "—"
                              ),
                            },
                            {
                              label: "Payment",
                              value: expenseTender ? (
                                <MoneyText value={expenseTender} />
                              ) : (
                                "Check the amount"
                              ),
                            },
                            {
                              label: "Payment matches amount",
                              value:
                                expenseMoney &&
                                expenseTender &&
                                expenseMoney === expenseTender ? (
                                  <Badge variant="secondary">Yes</Badge>
                                ) : (
                                  <Badge variant="outline">Not yet</Badge>
                                ),
                            },
                            {
                              label: "Saved record",
                              value: "The saved expense updates your books.",
                            },
                          ]}
                          warning={
                            !expensePeriod || !expenseMoney ? (
                              <p className="text-sm text-muted-foreground">
                                {!expensePeriod
                                  ? "Choose an open accounting period before saving. "
                                  : null}
                                {!expenseMoney
                                  ? "Enter a valid amount in QAR."
                                  : null}
                              </p>
                            ) : undefined
                          }
                        />

                        <p className="text-xs text-muted-foreground">
                          Safe to try again. It won’t be saved twice.
                        </p>
                      </StepPanel>
                    </StepFlow>
                  </section>
                ) : null}
                {books && selectedAction.tab === "card" ? (
                  <section className="flex max-w-[40rem] flex-1 flex-col gap-4">
                    <StepFlow
                      key={cardKey.key}
                      fill
                      step={cardStep}
                      onStepChange={setCardStep}
                      finalAction={
                        <Button
                          type="button"
                          disabled={cardPending}
                          onClick={async () => {
                            if (cardPending) return
                            const retrying = cardCommand.current !== null
                            const command = cardCommand.current ?? {
                              idempotency_key: cardKey.key,
                              period_id: cardPeriod,
                              clearing_amount:
                                parseStaffMoney(cardClear) ?? cardClear,
                              fee_amount: parseStaffMoney(cardFee) ?? cardFee,
                              bank_amount:
                                parseStaffMoney(cardBank) ?? cardBank,
                              terminal_reference: cardRef || null,
                            }
                            cardCommand.current = command
                            setCardPending(true)
                            try {
                              const settlement = await businessAction(() =>
                                postCardSettlement(command)
                              )
                              if (
                                !settlement.document?.id ||
                                !settlement.document.doc_number
                              )
                                throw new Error(UNCERTAIN_OUTCOME_MESSAGE)
                              cardCommand.current = null
                              setCardUncertain(false)
                              cardKey.rotate()
                              setCardStep(0)
                              setCompletion({
                                actionId: "card-settlement",
                                title: "Card payout saved",
                                description:
                                  "The card payout is saved and your card balance is updated.",
                                document: settlement.document,
                              })
                              toast.success("Card payout saved")
                              void refreshAfterPosting(queryClient).then(
                                (refreshed) => {
                                  if (!refreshed)
                                    toast.warning(
                                      "Card payout saved. Reload the page to see the latest details."
                                    )
                                }
                              )
                            } catch (error) {
                              const keepCommand =
                                retrying || !isDefiniteRejection(error)
                              setCardUncertain(keepCommand)
                              if (!keepCommand) {
                                cardCommand.current = null
                                cardKey.rotate()
                              }
                              toast.error(
                                error instanceof Error
                                  ? error.message
                                  : GENERIC_FAILURE_MESSAGE
                              )
                            } finally {
                              setCardPending(false)
                            }
                          }}
                        >
                          {cardPending ? (
                            <>
                              <Spinner data-icon="inline-start" />
                              Saving…
                            </>
                          ) : cardUncertain ? (
                            "Try again"
                          ) : (
                            "Save card payout"
                          )}
                        </Button>
                      }
                      pending={cardPending || cardUncertain}
                      steps={[
                        {
                          title: "Card payout details",
                          description:
                            "Choose the accounting period, then enter the card total, fees and what reached the bank.",
                          valid: cardUncertain || validCardSettlement,
                          hint: "Enter the card total and what reached the bank. Bank plus fees must equal the card total.",
                        },
                        {
                          title: "Review card payout",
                          description:
                            "Check the amounts before saving the card payout.",
                        },
                      ]}
                    >
                      <StepPanel step={0}>
                        <FieldGroup
                          density="compact"
                          layout="responsive-two-column"
                        >
                          <PeriodField
                            id="cd-period"
                            value={cardPeriod}
                            onChange={setCardPeriod}
                          />
                          <Field>
                            <FieldLabel htmlFor="cd-clear">
                              Card total
                            </FieldLabel>
                            <Input
                              id="cd-clear"
                              value={cardClear}
                              onChange={(event) =>
                                setCardClear(event.target.value)
                              }
                              autoComplete="off"
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="cd-fee">Fees</FieldLabel>
                            <Input
                              id="cd-fee"
                              value={cardFee}
                              onChange={(event) =>
                                setCardFee(event.target.value)
                              }
                              autoComplete="off"
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="cd-bank">
                              Amount in bank
                            </FieldLabel>
                            <Input
                              id="cd-bank"
                              value={cardBank}
                              onChange={(event) =>
                                setCardBank(event.target.value)
                              }
                              autoComplete="off"
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="cd-ref">
                              Terminal reference
                            </FieldLabel>
                            <Input
                              id="cd-ref"
                              value={cardRef}
                              onChange={(event) =>
                                setCardRef(event.target.value)
                              }
                              autoComplete="off"
                            />
                          </Field>
                        </FieldGroup>
                      </StepPanel>
                      <StepPanel step={1}>
                        <PostingReview
                          items={[
                            {
                              label: "Card total",
                              value: parseStaffMoney(
                                cardClear.trim() || "0.00"
                              ) ? (
                                <MoneyText
                                  value={parseStaffMoney(
                                    cardClear.trim() || "0.00"
                                  )!}
                                />
                              ) : (
                                "—"
                              ),
                            },
                            {
                              label: "Bank + fees",
                              value:
                                "Must equal the card total. Checked when you save.",
                            },
                            {
                              label: "Saved record",
                              value:
                                "The saved payout updates your card balance.",
                            },
                          ]}
                          warning={
                            !cardPeriod ? (
                              <p className="text-sm text-muted-foreground">
                                Choose an open accounting period before saving.
                              </p>
                            ) : undefined
                          }
                        />

                        <p className="text-xs text-muted-foreground">
                          Safe to try again. It won’t be saved twice.
                        </p>
                      </StepPanel>
                    </StepFlow>
                  </section>
                ) : null}
              </>
            )}
          </section>
        </MoneyActionSurface>
      ) : null}
    </div>
  )
}

function MoneyActionSurface({
  sheet,
  stepFooter,
  title,
  description,
  pending,
  dirty,
  discardOpen = false,
  onKeepEditing,
  onConfirmDiscard,
  onClose,
  onDiscard,
  onGuardChange,
  moneyTask,
  children,
}: {
  sheet: boolean
  stepFooter: boolean
  title: string
  description: string
  pending: boolean
  dirty: boolean
  discardOpen?: boolean
  onKeepEditing?: () => void
  onConfirmDiscard?: () => void
  onClose: () => void
  onDiscard: () => void
  onGuardChange: (guarded: boolean) => void
  moneyTask?: (MoneyFormProps & { hostKey: string }) | null
  children: import("react").ReactNode
}) {
  const discardDialog = (
    <AlertDialog
      open={discardOpen}
      onOpenChange={(next) => {
        if (!next) onKeepEditing?.()
      }}
    >
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
          <AlertDialogDescription>
            Your unsaved changes will be cleared.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel autoFocus>Keep editing</AlertDialogCancel>
          <AlertDialogAction
            type="button"
            variant="outline"
            onClick={onConfirmDiscard}
          >
            Discard
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
  if (!sheet) {
    return (
      <>
        {children}
        {discardDialog}
      </>
    )
  }
  const sheetNode = (
    <FormSheet
      stepFooter={stepFooter}
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={title}
      description={description}
      pending={pending}
      dirty={dirty}
      onDiscard={onDiscard}
      bodyClassName="flex flex-col"
      size="lg"
      footer={null}
    >
      {children}
    </FormSheet>
  )
  // Receipt/payment tasks are hosted above the responsive sheet so a
  // breakpoint keeps the complete task; key per action for draft isolation.
  if (!moneyTask) return sheetNode
  const { hostKey, ...hostProps } = moneyTask
  return (
    <MoneyFormTaskHost
      key={hostKey}
      {...hostProps}
      onGuardChange={onGuardChange}
    >
      {sheetNode}
    </MoneyFormTaskHost>
  )
}

/**
 * Cash in or out leads with its form; the till summary waits behind one
 * collapsed disclosure (calm-flow rule 5). Other till tasks show it inline.
 */
function TillSummaryDisclosure({
  collapsed,
  children,
}: {
  collapsed: boolean
  children: ReactNode
}) {
  if (!collapsed) return <>{children}</>
  return (
    <Collapsible className="order-last">
      <CollapsibleTrigger
        render={<Button type="button" variant="ghost" size="sm" />}
      >
        Till summary
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-2">{children}</CollapsibleContent>
    </Collapsible>
  )
}

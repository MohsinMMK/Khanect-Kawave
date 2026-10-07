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
import { useEffect, useMemo, useRef, useState } from "react"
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
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { PeriodField } from "@/components/period-field"
import { MoneyText } from "@/components/money-text"
import { WorkspaceHeader, WorkspaceTitle } from "@/components/workspace-heading"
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
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Input } from "@/components/ui/input"
import {
  closeCashSession,
  createExpenseCategory,
  fetchCashReconciliation,
  fetchCashSessions,
  fetchDueQueue,
  fetchExpenseCategories,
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
import { sessionRuntime } from "@/lib/session-runtime"
import { keys } from "@/lib/query-keys"
import type { OpenPeriod } from "@/lib/types"
import { addMoney, parseStaffMoney } from "@/lib/money"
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

  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  const queryClient = useQueryClient()
  const [search, setSearch] = useState("")
  const [selectedActionId, setSelectedActionId] =
    useState<MoneyActionId | null>(initialActionFor(initialTab))
  const returnFocusActionId = useRef<MoneyActionId | null>(null)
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
  const reconciliation = useQuery({
    queryKey: keys.cashReconciliation(selectedSessionId || "none"),
    queryFn: () => fetchCashReconciliation(selectedSessionId),
    enabled: selectedSessionVerified,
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
  const [movePeriod, setMovePeriod] = useState("")
  const [counted, setCounted] = useState("")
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
  const [lifecycleError, setLifecycleError] = useState<string | null>(null)
  const [closeConfirmationOpen, setCloseConfirmationOpen] = useState(false)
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
  const validMoveAmount = parseStaffMoney(moveAmount.trim())
  const validCountedCash = parseStaffMoney(counted.trim())
  const canMove =
    selectedSessionVerified &&
    Boolean(movePeriod) &&
    Boolean(validMoveAmount) &&
    validMoveAmount !== "0.00" &&
    !validMoveAmount?.startsWith("-")
  const canClose =
    selectedSessionVerified &&
    Boolean(closePeriod) &&
    Boolean(validCountedCash) &&
    !validCountedCash?.startsWith("-")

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
      if (
        !result?.id ||
        (command.action === "move"
          ? !("doc_number" in result && result.doc_number)
          : result.id !== command.sessionId ||
            !("status" in result && result.status === "closed"))
      )
        throw new Error("Posted till response is unavailable.")
      succeeded = true
      attemptedTillCommand.current = null
      setLifecycleLocked(false)
      if (command.action === "move") {
        moveKey.rotate()
        setCompletion({
          actionId: "cash-movement",
          title: "Cash movement posted",
          description: "The posted movement now governs expected till cash.",
          document: result as Awaited<ReturnType<typeof moveCash>>,
        })
        toast.success("Movement posted")
      } else {
        closeKey.rotate()
        closeConfirmationRef.current = false
        setCloseConfirmationOpen(false)
        setCompletion({
          actionId: "cash-shift",
          title: "Till closed",
          description:
            "The posted close locked the cash session with its recorded variance.",
        })
        toast.success("Till closed")
      }
      void queryClient.invalidateQueries({ queryKey: keys.cash })
      void queryClient.invalidateQueries({
        queryKey: keys.cashReconciliation(command.sessionId),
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
        ? "Till action posted. Some displayed data could not refresh."
        : error instanceof Error
          ? error.message
          : "Till action failed"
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
  const [expensePending, setExpensePending] = useState(false)
  const [cardPending, setCardPending] = useState(false)
  // Guided-task steps owned above FormSheet so a breakpoint remount of the
  // sheet subtree keeps the review position (Back still only changes step).
  const [expenseStep, setExpenseStep] = useState(0)
  const [cardStep, setCardStep] = useState(0)

  const openMut = useMutation({
    mutationFn: () =>
      openCashSession({
        opening_cash: parseStaffMoney(opening) ?? opening,
      }),
    onSuccess: async (session) => {
      void queryClient.invalidateQueries({ queryKey: keys.cash })
      if (session.id && session.status === "open") {
        setSelectedSessionId(session.id)
        setHasSelectedSession(true)
      }
      setOpening("0.00")
      setCompletion({
        actionId: "cash-shift",
        title: "Till opened",
        description: "The open cash session now governs expected till cash.",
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
    () => MONEY_ACTIONS.filter((action) => !action.requiresBooks || books),
    [books]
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
      (selectedActionId === "cash-shift" && Boolean(counted || closePeriod)) ||
      (selectedActionId === "cash-movement" &&
        Boolean(moveAmount || movePeriod || moveKind !== "in")) ||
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
    categoryPending ||
    cardPending

  useEffect(() => {
    if (selectedAction || !returnFocusActionId.current) return
    const actionId = returnFocusActionId.current
    returnFocusActionId.current = null
    document.getElementById(`money-action-${actionId}`)?.focus()
  }, [selectedAction])

  const returnToActions = () => {
    if (
      workspaceBusy ||
      moneyFormGuardRef.current ||
      lifecycleGuarded() ||
      closeConfirmationRef.current
    )
      return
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
        setClosePeriod("")
        break
      case "cash-movement":
        setMoveKind("in")
        setMoveAmount("")
        setMovePeriod("")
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
        title: "Customer receipt",
        historicalOperation: "customer_receipt" as const,
        description: "Credits AR. Does not create revenue.",
        partyMode: "customer" as const,
        allowAllocations: true,
        allocateKind: "receivable" as const,
        submitLabel: "Post receipt",
        onSubmit: (payload: MoneyFormPayload) =>
          businessAction(() => postReceipt(payload)),
      }
    }
    if (selectedAction.tab === "deposit") {
      if (selectedAction.id === "customer-deposit") {
        return {
          ...hosted,
          title: "Customer deposit",
          historicalOperation: "customer_deposit" as const,
          description:
            "Liability, not revenue. Optional apply to a receivable.",
          partyMode: "customer" as const,
          allowAllocations: true,
          allocateKind: "receivable" as const,
          submitLabel: "Post deposit",
          onSubmit: (payload: MoneyFormPayload) =>
            businessAction(() => postDeposit(payload)),
        }
      }
      return {
        ...hosted,
        title: "Deposit refund",
        description: "Refund unallocated deposit.",
        partyMode: "customer" as const,
        allowAllocations: false,
        submitLabel: "Refund deposit",
        onSubmit: (payload: MoneyFormPayload) =>
          businessAction(() => postDepositRefund(payload)),
      }
    }
    if (books && selectedAction.tab === "payment") {
      return {
        ...hosted,
        title: "Supplier payment",
        historicalOperation: "supplier_payment" as const,
        description: "Settles AP. Does not recost stock.",
        partyMode: "supplier" as const,
        allowAllocations: true,
        allocateKind: "payable" as const,
        submitLabel: "Post payment",
        onSubmit: (payload: MoneyFormPayload) =>
          businessAction(() => postPayment(payload)),
      }
    }
    if (books && selectedAction.tab === "advance") {
      if (selectedAction.id === "supplier-advance") {
        return {
          ...hosted,
          title: "Supplier advance",
          historicalOperation: "supplier_advance" as const,
          description: "Asset until allocated to a payable.",
          partyMode: "supplier" as const,
          allowAllocations: true,
          allocateKind: "payable" as const,
          submitLabel: "Post advance",
          onSubmit: (payload: MoneyFormPayload) =>
            businessAction(() => postAdvance(payload)),
        }
      }
      return {
        ...hosted,
        title: "Advance refund",
        description: "Refund unallocated advance.",
        partyMode: "supplier" as const,
        allowAllocations: false,
        submitLabel: "Refund advance",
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
        <WorkspaceTitle className="flex-1 text-start">Money</WorkspaceTitle>
        <span aria-hidden="true" className="size-11 shrink-0 md:hidden" />
      </WorkspaceHeader>
      {!selectedAction || useActionSheet ? (
        <section
          aria-label="Money actions"
          className="@container/money-actions flex w-full min-w-0 flex-col gap-5"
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
                    className="p-3 sm:p-5"
                  >
                    <header className="mb-2">
                      <h2
                        id={`money-${item.value}-heading`}
                        className="font-heading text-lg font-semibold"
                      >
                        <bdi>
                          {normalizedSearch ? item.label : item.heading}
                        </bdi>
                      </h2>
                    </header>
                    <div className="rounded-2xl bg-muted/50">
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
                    </div>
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
            className="flex max-w-5xl flex-1 flex-col gap-5"
          >
            {!useActionSheet ? (
              <header className="flex items-center gap-3">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label="Back to money actions"
                  className="size-12 shrink-0 [&_svg]:size-6"
                  disabled={workspaceBusy}
                  onClick={returnToActions}
                >
                  <HugeiconsIcon
                    icon={ArrowLeft01Icon}
                    className="rtl:rotate-180"
                    aria-hidden="true"
                  />
                </Button>
                <div>
                  <h2
                    id="selected-money-action"
                    tabIndex={-1}
                    className="font-heading text-xl font-semibold outline-none"
                  >
                    <bdi>{selectedAction.label}</bdi>
                  </h2>
                </div>
              </header>
            ) : null}
            {completion?.actionId === selectedAction.id ? (
              <MoneyActionCompletion
                title={completion.title}
                description={completion.description}
                document={completion.document}
                onStartAnother={startAnother}
              />
            ) : (
              <>
                {selectedAction.tab === "receipt" ? (
                  <MoneyForm
                    initialPartyId={initialPartyId}
                    title="Customer receipt"
                    historicalOperation="customer_receipt"
                    description="Credits AR. Does not create revenue."
                    partyMode="customer"
                    allowAllocations
                    allocateKind="receivable"
                    submitLabel="Post receipt"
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
                      title="Customer deposit"
                      historicalOperation="customer_deposit"
                      description="Liability, not revenue. Optional apply to a receivable."
                      partyMode="customer"
                      allowAllocations
                      allocateKind="receivable"
                      submitLabel="Post deposit"
                      onSubmit={(payload) =>
                        businessAction(() => postDeposit(payload))
                      }
                      onBusyChange={setMoneyFormPending}
                      onDirtyChange={setMoneyFormDirty}
                    />
                  ) : (
                    <MoneyForm
                      initialPartyId={initialPartyId}
                      title="Deposit refund"
                      description="Refund unallocated deposit."
                      partyMode="customer"
                      allowAllocations={false}
                      submitLabel="Refund deposit"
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
                    title="Supplier payment"
                    historicalOperation="supplier_payment"
                    description="Settles AP. Does not recost stock."
                    partyMode="supplier"
                    allowAllocations
                    allocateKind="payable"
                    submitLabel="Post payment"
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
                      title="Supplier advance"
                      historicalOperation="supplier_advance"
                      description="Asset until allocated to a payable."
                      partyMode="supplier"
                      allowAllocations
                      allocateKind="payable"
                      submitLabel="Post advance"
                      onSubmit={(payload) =>
                        businessAction(() => postAdvance(payload))
                      }
                      onBusyChange={setMoneyFormPending}
                      onDirtyChange={setMoneyFormDirty}
                    />
                  ) : (
                    <MoneyForm
                      initialPartyId={initialPartyId}
                      title="Advance refund"
                      description="Refund unallocated advance."
                      partyMode="supplier"
                      allowAllocations={false}
                      submitLabel="Refund advance"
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
                    {openSessions.length > 0 || selectedSessionId ? (
                      <Field>
                        <FieldLabel htmlFor="lifecycle-session">
                          Till for reconciliation and cash actions
                        </FieldLabel>
                        <NativeSelect
                          id="lifecycle-session"
                          className="w-full min-w-0"
                          dir="ltr"
                          value={selectedSessionId}
                          disabled={
                            lifecycleLocked ||
                            closeConfirmationOpen ||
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
                            }
                          }}
                        >
                          <NativeSelectOption value="" disabled>
                            Choose an open till
                          </NativeSelectOption>
                          {selectedSessionId && !openSession ? (
                            <NativeSelectOption value={selectedSessionId}>
                              Unavailable till · {selectedSessionId}
                            </NativeSelectOption>
                          ) : null}
                          {openSessions.map((session) => (
                            <NativeSelectOption
                              key={session.id}
                              value={session.id}
                            >
                              Opened {session.opened_at} · Staff{" "}
                              {session.opened_by_user_id} · Till {session.id}
                            </NativeSelectOption>
                          ))}
                        </NativeSelect>
                        <p
                          id="lifecycle-session-hint"
                          className="text-sm text-muted-foreground"
                        >
                          {lifecycleLocked ? (
                            <>
                              Original cash action remains locked to till{" "}
                              <bdi dir="ltr">{selectedSessionId}</bdi>. Only an
                              identical retry is available after an unknown
                              outcome.
                            </>
                          ) : sessions.isFetching ? (
                            "Loading open tills. The selected identity is kept; wait before a new cash action."
                          ) : !sessions.isSuccess ? (
                            "Till list unavailable. The selected identity is kept; retry before a new cash action."
                          ) : selectedSessionId && !openSession ? (
                            "Selected till is no longer open. The selection is kept; choose another till before a new cash action."
                          ) : !selectedSessionId ? (
                            "Choose the till to reconcile, move cash or close."
                          ) : (
                            <>
                              Reconciliation and cash actions use till{" "}
                              <bdi dir="ltr">{selectedSessionId}</bdi>.
                            </>
                          )}
                        </p>
                      </Field>
                    ) : null}
                    {lifecycleError && !closeConfirmationOpen ? (
                      <Alert variant="destructive">
                        <AlertTitle>
                          {lifecycleLocked
                            ? "Till outcome unknown"
                            : "Till action rejected"}
                        </AlertTitle>
                        <AlertDescription>
                          {lifecycleError}
                          {lifecycleLocked
                            ? " Original till, amount, period and key are locked. Retry only the identical cash action, even if the till list changes."
                            : " Review the retained details before trying again."}
                        </AlertDescription>
                      </Alert>
                    ) : null}
                    {selectedAction.id !== "cash-shift" ||
                    !sessions.isSuccess ||
                    sessions.data.length > 0 ? (
                      <div
                        className={
                          selectedAction.id === "cash-shift"
                            ? "order-last"
                            : undefined
                        }
                      >
                        <QueryGate
                          isPending={sessions.isPending}
                          error={sessions.error}
                          onRetry={() => void sessions.refetch()}
                          isRetrying={sessions.isFetching}
                        >
                          <RecordsTable
                            rows={sessions.data ?? []}
                            emptyTitle="No cash sessions"
                            emptyDescription="Open the till to start a cash shift."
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
                                header: "Opening",
                                cell: (row) => (
                                  <MoneyText value={row.opening_cash} />
                                ),
                              },
                              {
                                id: "exp",
                                header: "Expected",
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
                                header: "Variance",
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
                    {selectedSessionVerified ? (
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
                            <div className="flex flex-col gap-1">
                              <h3
                                id="daily-reconciliation-heading"
                                className="font-heading font-semibold"
                              >
                                Daily reconciliation
                              </h3>
                              <p className="text-sm text-muted-foreground">
                                Till close is operational and does not close the
                                accounting period.
                              </p>
                            </div>
                            <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                              {[
                                [
                                  "Opening cash",
                                  reconciliation.data.opening_cash,
                                ],
                                [
                                  "Manual cash in",
                                  reconciliation.data.cash_movements_in,
                                ],
                                [
                                  "Manual cash out",
                                  reconciliation.data.cash_movements_out,
                                ],
                                [
                                  "Settlement cash in",
                                  reconciliation.data.cash_settlements_in,
                                ],
                                [
                                  "Settlement cash out",
                                  reconciliation.data.cash_settlements_out,
                                ],
                                [
                                  "Expected cash",
                                  reconciliation.data.expected_cash,
                                ],
                              ].map(([label, value]) => (
                                <div
                                  key={label}
                                  className="rounded-lg bg-muted/50 p-3"
                                >
                                  <dt className="text-xs text-muted-foreground">
                                    {label}
                                  </dt>
                                  <dd className="mt-1 font-medium">
                                    <MoneyText value={value} />
                                  </dd>
                                </div>
                              ))}
                            </dl>
                            <div className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
                              <p>
                                Counted:{" "}
                                {reconciliation.data.counted_cash.amount ? (
                                  <MoneyText
                                    value={
                                      reconciliation.data.counted_cash.amount
                                    }
                                  />
                                ) : (
                                  <Badge variant="outline">Pending</Badge>
                                )}
                              </p>
                              <p>
                                Variance:{" "}
                                {reconciliation.data.variance.amount ? (
                                  <MoneyText
                                    value={reconciliation.data.variance.amount}
                                  />
                                ) : (
                                  <Badge variant="outline">Pending</Badge>
                                )}
                              </p>
                            </div>
                            <section
                              className="mt-4 border-t pt-4"
                              aria-label="Shop card clearing"
                            >
                              <div>
                                <h4 className="text-sm font-medium">
                                  Shop card clearing
                                </h4>
                                <p className="mt-1 text-xs text-muted-foreground">
                                  All posted shop history; separate from this
                                  till because terminal settlements do not
                                  belong to a cash session.
                                </p>
                              </div>
                              <dl className="mt-3 grid gap-3 sm:grid-cols-3">
                                {[
                                  [
                                    "Collected",
                                    reconciliation.data.card_collected,
                                  ],
                                  ["Settled", reconciliation.data.card_settled],
                                  [
                                    "Outstanding",
                                    reconciliation.data.card_outstanding,
                                  ],
                                ].map(([label, amount]) => (
                                  <div
                                    key={label as string}
                                    className="rounded-lg bg-muted/50 p-3"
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
                                          {
                                            (
                                              amount as typeof reconciliation.data.card_collected
                                            ).status
                                          }
                                        </Badge>
                                      )}
                                    </dd>
                                  </div>
                                ))}
                              </dl>
                            </section>
                            <p className="mt-4 border-t pt-3 text-xs text-muted-foreground">
                              {reconciliation.data.correction_policy}
                            </p>
                            {reconciliation.data.sources.length > 0 ? (
                              <div className="mt-4 border-t pt-4">
                                <h4 className="mb-2 text-sm font-medium">
                                  Source documents
                                </h4>
                                <RecordsTable
                                  rows={reconciliation.data.sources.map(
                                    (row, index) => ({
                                      ...row,
                                      id: `${row.document_id}-${row.method}-${row.direction}-${index}`,
                                    })
                                  )}
                                  emptyTitle="No source documents"
                                  emptyDescription="No posted settlements are linked to this session."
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
                                      cell: (row) => row.method,
                                    },
                                    {
                                      id: "direction",
                                      header: "Direction",
                                      cell: (row) => row.direction,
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
                                  Shop card source documents
                                </h4>
                                <RecordsTable
                                  rows={reconciliation.data.card_sources.map(
                                    (row, index) => ({
                                      ...row,
                                      id: `${row.document_id}-${row.direction}-${index}`,
                                    })
                                  )}
                                  emptyTitle="No card source documents"
                                  emptyDescription="No posted terminal settlements are available."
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
                                      cell: (row) => row.direction,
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
                    ) : null}
                    {sessions.isSuccess || lifecycleLocked ? (
                      !lifecycleLocked &&
                      sessions.isSuccess &&
                      !sessions.isFetching &&
                      openSessions.length === 0 ? (
                        selectedAction.id === "cash-movement" ? (
                          <Alert>
                            <AlertTitle>Open the till first</AlertTitle>
                            <AlertDescription>
                              Cash movements must belong to the current open
                              cash shift.
                            </AlertDescription>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => setSelectedActionId("cash-shift")}
                            >
                              Go to cash shift
                            </Button>
                          </Alert>
                        ) : (
                          <section className="flex max-w-[40rem] flex-1 flex-col gap-5">
                            <header className="flex flex-col gap-1">
                              <h2 className="font-heading text-lg font-semibold">
                                Open till
                              </h2>
                              <p className="text-sm text-muted-foreground">
                                Enter the cash in the drawer before starting the
                                shift.
                              </p>
                            </header>
                            <FieldGroup
                              density="compact"
                              layout="responsive-two-column"
                            >
                              <Field>
                                <FieldLabel htmlFor="till-open">
                                  Opening cash
                                </FieldLabel>
                                <Input
                                  id="till-open"
                                  value={opening}
                                  onChange={(event) =>
                                    setOpening(event.target.value)
                                  }
                                  inputMode="decimal"
                                  autoComplete="off"
                                />
                              </Field>
                            </FieldGroup>
                            <PostingReview
                              items={[
                                {
                                  label: "Opening",
                                  value: parseStaffMoney(
                                    opening.trim() || "0.00"
                                  ) ? (
                                    <MoneyText
                                      value={parseStaffMoney(
                                        opening.trim() || "0.00"
                                      )!}
                                    />
                                  ) : (
                                    "—"
                                  ),
                                },
                                {
                                  label: "Shift",
                                  value: "Starts with this cash balance.",
                                },
                              ]}
                            />
                            <Button
                              type="button"
                              disabled={openMut.isPending}
                              onClick={() => openMut.mutate()}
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
                                  : "Failed"}
                              </p>
                            ) : null}
                          </section>
                        )
                      ) : selectedAction.id === "cash-movement" ? (
                        <section className="flex max-w-[40rem] flex-1 flex-col gap-5">
                          <header className="flex flex-col gap-1">
                            <h2 className="font-heading text-lg font-semibold">
                              Cash movement
                            </h2>
                            <p className="text-sm text-muted-foreground">
                              Cash in or out of the open till. Expected includes
                              both posted movements and cash settlements linked
                              to this session.
                            </p>
                          </header>
                          <FieldGroup
                            density="compact"
                            layout="responsive-two-column"
                          >
                            <Field>
                              <FieldLabel id="move-kind-label">
                                Move kind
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
                              />
                            </Field>
                            <fieldset disabled={lifecycleLocked}>
                              <PeriodField
                                id="move-period"
                                value={movePeriod}
                                onChange={(period) => {
                                  if (!lifecycleGuarded()) setMovePeriod(period)
                                }}
                              />
                            </fieldset>
                          </FieldGroup>
                          <PostingReview
                            items={[
                              {
                                label: "Till",
                                value: selectedSessionId ? (
                                  <bdi dir="ltr">{selectedSessionId}</bdi>
                                ) : (
                                  "Choose an open till"
                                ),
                              },
                              {
                                label: "Movement",
                                value: (
                                  <span>
                                    {moveKind === "in" ? "Cash in" : "Cash out"}{" "}
                                    ·{" "}
                                    <bdi dir="ltr">
                                      {parseStaffMoney(
                                        moveAmount.trim() || "0.00"
                                      ) ?? "invalid amount"}
                                    </bdi>
                                  </span>
                                ),
                              },
                              {
                                label: "Server truth",
                                value: "Posted movement governs expected cash.",
                              },
                            ]}
                            warning={
                              !movePeriod ||
                              !parseStaffMoney(moveAmount.trim() || "") ? (
                                <p className="text-sm text-muted-foreground">
                                  {!movePeriod
                                    ? "Open period required before post. "
                                    : null}
                                  {!parseStaffMoney(moveAmount.trim() || "")
                                    ? "Valid QAR amount required."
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
                                Posting…
                              </>
                            ) : (
                              "Post movement"
                            )}
                          </Button>
                          <p className="text-xs text-muted-foreground">
                            Idempotency {moveKey.key}. Retry keeps this key
                            until success.
                          </p>
                        </section>
                      ) : (
                        <section className="flex max-w-[40rem] flex-1 flex-col gap-5">
                          <header className="flex flex-col gap-1">
                            <h2 className="font-heading text-lg font-semibold">
                              Close till
                            </h2>
                            <p className="text-sm text-muted-foreground">
                              Counted cash computes variance against expected.
                              Not period close.
                            </p>
                          </header>
                          <FieldGroup
                            density="compact"
                            layout="responsive-two-column"
                          >
                            <Field>
                              <FieldLabel htmlFor="counted">
                                Counted cash
                              </FieldLabel>
                              <Input
                                id="counted"
                                value={counted}
                                disabled={
                                  lifecycleLocked || closeConfirmationOpen
                                }
                                onChange={(event) => {
                                  if (
                                    !lifecycleGuarded() &&
                                    !closeConfirmationRef.current
                                  )
                                    setCounted(event.target.value)
                                }}
                                inputMode="decimal"
                                autoComplete="off"
                              />
                            </Field>
                            <fieldset
                              disabled={
                                lifecycleLocked || closeConfirmationOpen
                              }
                            >
                              <PeriodField
                                id="close-period"
                                value={closePeriod}
                                onChange={(period) => {
                                  if (
                                    !lifecycleGuarded() &&
                                    !closeConfirmationRef.current
                                  )
                                    setClosePeriod(period)
                                }}
                              />
                            </fieldset>
                          </FieldGroup>
                          <PostingReview
                            items={[
                              {
                                label: "Till",
                                value: selectedSessionId ? (
                                  <bdi dir="ltr">{selectedSessionId}</bdi>
                                ) : (
                                  "Choose an open till"
                                ),
                              },
                              {
                                label: "Counted",
                                value: parseStaffMoney(
                                  counted.trim() || "0.00"
                                ) ? (
                                  <MoneyText
                                    value={parseStaffMoney(
                                      counted.trim() || "0.00"
                                    )!}
                                  />
                                ) : (
                                  "—"
                                ),
                              },
                              {
                                label: "After closing",
                                value:
                                  "The final cash count and difference are saved.",
                              },
                            ]}
                            warning={
                              !closePeriod ||
                              !parseStaffMoney(counted.trim() || "") ? (
                                <p className="text-sm text-muted-foreground">
                                  {!closePeriod
                                    ? "Open period required before close. "
                                    : null}
                                  {!parseStaffMoney(counted.trim() || "")
                                    ? "Valid counted cash required."
                                    : null}
                                </p>
                              ) : undefined
                            }
                          />
                          <AlertDialog
                            open={closeConfirmationOpen}
                            onOpenChange={(open) => {
                              if (lifecycleGuarded()) return
                              closeConfirmationRef.current = open
                              setCloseConfirmationOpen(open)
                            }}
                          >
                            <AlertDialogTrigger
                              render={
                                <Button
                                  type="button"
                                  variant="destructive"
                                  disabled={
                                    closePending ||
                                    (!lifecycleLocked && !canClose)
                                  }
                                />
                              }
                            >
                              Close till
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                              <AlertDialogHeader>
                                <AlertDialogTitle>
                                  Close till{" "}
                                  <bdi dir="ltr">{selectedSessionId}</bdi>?
                                </AlertDialogTitle>
                                <AlertDialogDescription>
                                  Counted cash locks the session with variance
                                  against expected. Post a movement instead for
                                  corrections.
                                </AlertDialogDescription>
                              </AlertDialogHeader>
                              <PostingReview
                                items={[
                                  {
                                    label: "Till",
                                    value: (
                                      <bdi dir="ltr">{selectedSessionId}</bdi>
                                    ),
                                  },
                                  {
                                    label: "Counted",
                                    value: (
                                      <MoneyText
                                        value={validCountedCash ?? "0.00"}
                                      />
                                    ),
                                  },
                                  {
                                    label: "Period",
                                    value: closePeriodName ?? (
                                      <bdi dir="ltr">{closePeriod}</bdi>
                                    ),
                                  },
                                ]}
                              />
                              {lifecycleError ? (
                                <Alert variant="destructive">
                                  <AlertTitle>
                                    {lifecycleLocked
                                      ? "Till outcome unknown"
                                      : "Till action rejected"}
                                  </AlertTitle>
                                  <AlertDescription>
                                    {lifecycleError}
                                    {lifecycleLocked
                                      ? " Original till, amount, period and key are locked. Retry only the identical cash action, even if the till list changes."
                                      : " Cancel to review the retained details before trying again."}
                                  </AlertDescription>
                                </Alert>
                              ) : null}
                              <AlertDialogFooter>
                                <AlertDialogCancel disabled={lifecycleLocked}>
                                  Cancel
                                </AlertDialogCancel>
                                <AlertDialogAction
                                  variant="destructive"
                                  disabled={
                                    closePending ||
                                    (!lifecycleLocked && !canClose)
                                  }
                                  onClick={() => void postTillCommand("close")}
                                >
                                  {closePending ? (
                                    <>
                                      <Spinner data-icon="inline-start" />
                                      Closing…
                                    </>
                                  ) : (
                                    "Close till"
                                  )}
                                </AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>
                        </section>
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
                        emptyDescription="There are no open documents in this queue."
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
                            header: "Open amount",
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
                                value={row.due_status.replace("_", " ")}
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
                  <section className="flex flex-col gap-5">
                    <div className="flex max-w-[40rem] flex-col gap-4">
                      <h3 className="font-heading text-base font-semibold">
                        {categoryEditId ? "Edit category" : "New category"}
                      </h3>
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
                          label="Operating expense account"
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
                      Changes apply to future expenses. Posted expenses stay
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
                  <section className="flex max-w-[40rem] flex-1 flex-col gap-5">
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
                            setExpensePending(true)
                            try {
                              const document = await businessAction(() =>
                                postExpense({
                                  idempotency_key: expenseKey.key,
                                  period_id: expensePeriod,
                                  amount:
                                    parseStaffMoney(expenseAmount) ??
                                    expenseAmount,
                                  category_id: expenseCategory || null,
                                  account_id: expenseAccount || null,
                                  settlements: buildSettlements(
                                    expenseSettle,
                                    false
                                  ),
                                })
                              )
                              expenseKey.rotate()
                              setExpenseStep(0)
                              setCompletion({
                                actionId: "expense",
                                title: "Expense posted",
                                description:
                                  "The posted expense now governs the ledger.",
                                document,
                              })
                              toast.success("Expense posted")
                            } catch (error) {
                              toast.error(
                                error instanceof Error
                                  ? error.message
                                  : "Failed"
                              )
                            } finally {
                              setExpensePending(false)
                            }
                          }}
                        >
                          {expensePending ? (
                            <>
                              <Spinner data-icon="inline-start" />
                              Posting…
                            </>
                          ) : (
                            "Post expense"
                          )}
                        </Button>
                      }
                      pending={expensePending}
                      steps={[
                        {
                          title: "Expense details",
                          description:
                            "Choose the period, expense account, and amount.",
                          valid: Boolean(
                            expensePeriod &&
                            expenseAccount &&
                            expenseMoney &&
                            expenseMoney !== "0.00" &&
                            !expenseMoney.startsWith("-")
                          ),
                          hint: "Choose a period and expense account, and enter a positive amount.",
                        },
                        {
                          title: "Expense payment",
                          description: "Record the payment for this expense.",
                          valid: Boolean(
                            hasValidSettlements(expenseSettle, false) &&
                            expenseMoney === expenseTender
                          ),
                          hint: "Enter valid payment details matching the expense amount.",
                        },
                        {
                          title: "Review expense",
                          description:
                            "Check the expense and payment before posting.",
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
                            Posted expenses keep the category and account
                            snapshot even after later edits.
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
                              label: "Tender",
                              value: expenseTender ? (
                                <MoneyText value={expenseTender} />
                              ) : (
                                "invalid"
                              ),
                            },
                            {
                              label: "Tender match",
                              value:
                                expenseMoney &&
                                expenseTender &&
                                expenseMoney === expenseTender ? (
                                  <Badge variant="secondary">Match</Badge>
                                ) : (
                                  <Badge variant="outline">Must match</Badge>
                                ),
                            },
                            {
                              label: "Server truth",
                              value: "Posted expense governs ledger.",
                            },
                          ]}
                          warning={
                            !expensePeriod || !expenseMoney ? (
                              <p className="text-sm text-muted-foreground">
                                {!expensePeriod
                                  ? "Open period required before post. "
                                  : null}
                                {!expenseMoney
                                  ? "Valid QAR amount required."
                                  : null}
                              </p>
                            ) : undefined
                          }
                        />

                        <p className="text-xs text-muted-foreground">
                          Idempotency {expenseKey.key}. Retry keeps this key
                          until success.
                        </p>
                      </StepPanel>
                    </StepFlow>
                  </section>
                ) : null}
                {books && selectedAction.tab === "card" ? (
                  <section className="flex max-w-[40rem] flex-1 flex-col gap-5">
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
                            setCardPending(true)
                            try {
                              const settlement = await businessAction(() =>
                                postCardSettlement({
                                  idempotency_key: cardKey.key,
                                  period_id: cardPeriod,
                                  clearing_amount:
                                    parseStaffMoney(cardClear) ?? cardClear,
                                  fee_amount:
                                    parseStaffMoney(cardFee) ?? cardFee,
                                  bank_amount:
                                    parseStaffMoney(cardBank) ?? cardBank,
                                  terminal_reference: cardRef || null,
                                })
                              )
                              cardKey.rotate()
                              setCardStep(0)
                              setCompletion({
                                actionId: "card-settlement",
                                title: "Card settlement posted",
                                description:
                                  "The posted settlement now governs card clearing.",
                                document: settlement.document,
                              })
                              toast.success("Card settlement posted")
                            } catch (error) {
                              toast.error(
                                error instanceof Error
                                  ? error.message
                                  : "Failed"
                              )
                            } finally {
                              setCardPending(false)
                            }
                          }}
                        >
                          {cardPending ? (
                            <>
                              <Spinner data-icon="inline-start" />
                              Posting…
                            </>
                          ) : (
                            "Post settlement"
                          )}
                        </Button>
                      }
                      pending={cardPending}
                      steps={[
                        {
                          title: "Card settlement details",
                          description:
                            "Choose the period, then enter the settlement and fee.",
                          valid: validCardSettlement,
                          hint: "Choose a period. Enter positive clearing and bank amounts, with bank plus fee equal to clearing.",
                        },
                        {
                          title: "Review card settlement",
                          description:
                            "Check the amounts before posting the bank settlement.",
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
                              Clearing amount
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
                            <FieldLabel htmlFor="cd-fee">Fee amount</FieldLabel>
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
                              Bank amount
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
                              label: "Clearing",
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
                              label: "Bank + fee",
                              value: "Must equal clearing. Server validates.",
                            },
                            {
                              label: "Server truth",
                              value: "Posted settlement governs clearing.",
                            },
                          ]}
                          warning={
                            !cardPeriod ? (
                              <p className="text-sm text-muted-foreground">
                                Open period required before post.
                              </p>
                            ) : undefined
                          }
                        />

                        <p className="text-xs text-muted-foreground">
                          Idempotency {cardKey.key}. Retry keeps this key until
                          success.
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
  onClose: () => void
  onDiscard: () => void
  onGuardChange: (guarded: boolean) => void
  moneyTask?: (MoneyFormProps & { hostKey: string }) | null
  children: import("react").ReactNode
}) {
  if (!sheet) return children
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

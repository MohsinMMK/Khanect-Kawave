import { businessQueryKey } from "@/lib/session-runtime"
import { RecordPanel } from "@/components/ui/record-panel"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import {
  ArrowRight02Icon,
  InformationCircleIcon,
  Search01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { useNavigate } from "@tanstack/react-router"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { FormSheet } from "@/components/form-sheet"
import { TaskActionBar } from "@/components/task-action-bar"
import { MoneyText } from "@/components/money-text"
import { SimpleWorkspaceHeader } from "@/components/simple-workspace-header"
import { PeriodField } from "@/components/period-field"
import { PostingReview } from "@/components/posting-review"
import { ErrorAlert, PermissionAlert } from "@/components/query-state"
import { SettlementFields } from "@/components/settlement-fields"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Spinner } from "@/components/ui/spinner"
import {
  fetchDevices,
  fetchOpenPeriods,
  fetchParties,
  fetchVariants,
  postTradeIn,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { QuickPartySheet } from "@/features/parties/quick-party-sheet"
import { newIdempotencyKey } from "@/lib/idempotency"
import {
  moneyAtLeast,
  moneyEqual,
  moneyPositive,
  parseStaffMoney,
  subMoney,
} from "@/lib/money"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import {
  buildSettlements,
  EMPTY_SETTLEMENT,
  hasValidSettlements,
  settlementsDraftTotal,
  type SettlementDraft,
} from "@/lib/settlement"
import { deviceIdentityLabel } from "@/lib/staff-labels"

const TRADE_IN_STEPS = [
  {
    title: "Who is trading in?",
    description:
      "Choose an active customer who can both buy from and sell to the shop.",
  },
  {
    title: "When should this be recorded?",
    description:
      "The same open period will be used for the purchase and the sale.",
  },
  {
    title: "What are they trading in?",
    description:
      "Record the exact incoming device and the value agreed with the customer.",
  },
  {
    title: "Which device are they taking?",
    description: "Choose one available serialized unit and its sale price.",
  },
  {
    title: "How will the two sides be paid?",
    description:
      "Record each side separately, then choose the amount applied between their on-account balances.",
  },
  {
    title: "Ready to post this trade-in?",
    description:
      "Confirm the customer, devices, values, and payments before anything is posted.",
  },
] as const

type PaymentEditor = "purchase" | "sale" | null

function settlementMethodLabel(method: string) {
  if (method === "card_terminal") return "Card terminal"
  if (method === "bank_transfer") return "Bank transfer"
  if (method === "on_account") return "On account"
  return "Cash"
}

function settlementSummary(draft: SettlementDraft) {
  const settlements = buildSettlements(draft, true)
  return settlements.length
    ? settlements
        .map((settlement) => settlementMethodLabel(settlement.method))
        .join(" + ")
    : "Not set"
}

function SettlementReview({
  label,
  draft,
  total,
  appliedAmount,
}: {
  label: string
  draft: SettlementDraft
  total: string
  appliedAmount: string
}) {
  const settlements = buildSettlements(draft, true)
  const onAccount = parseStaffMoney(draft.on_account)
  const remainingOnAccount = onAccount
    ? subMoney(onAccount, appliedAmount)
    : null

  return (
    <div
      role="group"
      aria-label={`${label} details`}
      className="flex flex-col gap-1.5"
    >
      <ul className="flex flex-col gap-1">
        {settlements.map((settlement, index) => (
          <li
            key={`${settlement.method}-${index}`}
            className="flex flex-wrap items-baseline justify-between gap-x-3"
          >
            <span>{settlementMethodLabel(settlement.method)}</span>
            <span className="font-medium">
              <MoneyText value={settlement.amount} />
              {settlement.method === "card_terminal" &&
              settlement.terminal_reference
                ? ` · Ref ${settlement.terminal_reference}`
                : null}
            </span>
          </li>
        ))}
      </ul>
      <p className="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-border pt-1.5 font-medium">
        <span>Total</span>
        <MoneyText value={total} />
      </p>
      {remainingOnAccount !== null ? (
        <p dir="auto" className="text-xs text-muted-foreground">
          This trade-in's on-account amount after the applied offset:{" "}
          <MoneyText value={remainingOnAccount} />. This is not the customer's
          current balance.
        </p>
      ) : null}
    </div>
  )
}

function QueryLoading({ label }: { label: string }) {
  return (
    <div
      className="flex min-h-32 items-center justify-center gap-2 text-sm text-muted-foreground"
      aria-busy="true"
    >
      <Spinner />
      {label}
    </div>
  )
}

export function TradeInWorkspace({
  createRequested = false,
}: {
  createRequested?: boolean
}) {
  const { user } = useAuth()
  const navigate = useNavigate()
  const canWrite = user ? isBooksRole(user.role) : false
  const queryClient = useQueryClient()
  const [activeStep, setActiveStep] = useState(0)
  const [partySearch, setPartySearch] = useState("")
  const [quickCustomerOpen, setQuickCustomerOpen] = useState(false)
  const [deviceSearch, setDeviceSearch] = useState("")
  const [paymentEditor, setPaymentEditor] = useState<PaymentEditor>(null)
  const stepHeadingRef = useRef<HTMLHeadingElement>(null)
  const previousStepRef = useRef(activeStep)
  const [posted, setPosted] = useState<{
    sale: { id: string; doc_number: string }
    purchase: { id: string; doc_number: string }
  } | null>(null)
  const parties = useQuery({ queryKey: keys.parties, queryFn: fetchParties })
  const periods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
  })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
  })
  const devices = useQuery({
    queryKey: keys.devices("available"),
    queryFn: () => fetchDevices({ status: "available" }),
  })
  const [periodId, setPeriodId] = useState("")
  const [partyId, setPartyId] = useState("")
  const [offset, setOffset] = useState("")
  const [purchaseKey, setPurchaseKey] = useState(() =>
    newIdempotencyKey("ti-p")
  )
  const [saleKey, setSaleKey] = useState(() => newIdempotencyKey("ti-s"))
  const [tradeKey, setTradeKey] = useState(() => newIdempotencyKey("ti"))
  const [buyVariant, setBuyVariant] = useState("")
  const [buyCost, setBuyCost] = useState("")
  const [buyImei, setBuyImei] = useState("")
  const [buyImei2, setBuyImei2] = useState("")
  const [buySerialScope, setBuySerialScope] = useState("")
  const [purchaseSettle, setPurchaseSettle] =
    useState<SettlementDraft>(EMPTY_SETTLEMENT)
  const [saleDeviceId, setSaleDeviceId] = useState("")
  const [salePrice, setSalePrice] = useState("")
  const [saleSettle, setSaleSettle] =
    useState<SettlementDraft>(EMPTY_SETTLEMENT)

  const resetDraft = useCallback(() => {
    setActiveStep(0)
    setPartySearch("")
    setDeviceSearch("")
    setPaymentEditor(null)
    setPosted(null)
    setPeriodId("")
    setPartyId("")
    setOffset("")
    setBuyVariant("")
    setBuyCost("")
    setBuyImei("")
    setBuyImei2("")
    setBuySerialScope("")
    setPurchaseSettle(EMPTY_SETTLEMENT)
    setSaleDeviceId("")
    setSalePrice("")
    setSaleSettle(EMPTY_SETTLEMENT)
    setTradeKey(newIdempotencyKey("ti"))
    setPurchaseKey(newIdempotencyKey("ti-p"))
    setSaleKey(newIdempotencyKey("ti-s"))
  }, [])

  useEffect(() => {
    if (!createRequested || !canWrite) return
    let active = true
    queueMicrotask(() => {
      if (!active) return
      resetDraft()
      void navigate({
        to: "/trade-ins",
        search: { create: undefined },
        replace: true,
      })
    })
    return () => {
      active = false
    }
  }, [canWrite, createRequested, navigate, resetDraft])

  const eligibleParties = useMemo(
    () =>
      (parties.data ?? []).filter(
        (party) => party.is_active && party.is_customer && party.is_supplier
      ),
    [parties.data]
  )
  const visibleParties = useMemo(() => {
    const search = partySearch.trim().toLocaleLowerCase()
    if (!search) return eligibleParties
    return eligibleParties.filter((party) =>
      party.display_name.toLocaleLowerCase().includes(search)
    )
  }, [eligibleParties, partySearch])
  const serializedVariants = useMemo(
    () =>
      (variants.data ?? []).filter(
        (variant) => variant.is_active && variant.tracking_mode === "serialized"
      ),
    [variants.data]
  )
  const availableDevices = useMemo(
    () =>
      (devices.data ?? []).filter((device) => device.status === "available"),
    [devices.data]
  )
  const visibleDevices = useMemo(() => {
    const search = deviceSearch.trim().toLocaleLowerCase()
    if (!search) return availableDevices
    return availableDevices.filter((device) => {
      const deviceVariant = serializedVariants.find(
        (candidate) => candidate.id === device.variant_id
      )
      return [
        deviceVariant?.sku,
        deviceVariant?.name,
        ...device.identifiers.map((identifier) => identifier.value),
      ]
        .filter(Boolean)
        .join(" ")
        .toLocaleLowerCase()
        .includes(search)
    })
  }, [availableDevices, deviceSearch, serializedVariants])

  const buyCostMoney = parseStaffMoney(buyCost.trim() || "0.00")
  const salePriceMoney = parseStaffMoney(salePrice.trim() || "0.00")
  const offsetMoney = offset.trim() ? parseStaffMoney(offset.trim()) : null
  const purchaseTender = settlementsDraftTotal(purchaseSettle, true)
  const saleTender = settlementsDraftTotal(saleSettle, true)
  const party = eligibleParties.find((row) => row.id === partyId)
  const period = (periods.data ?? []).find((row) => row.id === periodId)
  const variant = serializedVariants.find((row) => row.id === buyVariant)
  const saleDevice = availableDevices.find((row) => row.id === saleDeviceId)
  const saleVariant = serializedVariants.find(
    (row) => row.id === saleDevice?.variant_id
  )
  const identifierKind = variant?.required_identifier_kind ?? "imei"
  const purchaseOnAccount = parseStaffMoney(purchaseSettle.on_account)
  const saleOnAccount = parseStaffMoney(saleSettle.on_account)
  const purchasePaymentValid = Boolean(
    buyCostMoney &&
    moneyPositive(buyCostMoney) &&
    purchaseTender &&
    hasValidSettlements(purchaseSettle, true) &&
    moneyEqual(buyCostMoney, purchaseTender)
  )
  const salePaymentValid = Boolean(
    salePriceMoney &&
    moneyPositive(salePriceMoney) &&
    saleTender &&
    hasValidSettlements(saleSettle, true) &&
    moneyEqual(salePriceMoney, saleTender)
  )
  const partyValid = Boolean(!parties.isPending && !parties.error && party)
  const periodValid = Boolean(!periods.isPending && !periods.error && period)
  const incomingValid = Boolean(
    !variants.isPending &&
    !variants.error &&
    variant &&
    buyImei.trim() &&
    (identifierKind !== "serial" || buySerialScope.trim()) &&
    moneyPositive(buyCostMoney ?? "")
  )
  const outgoingValid = Boolean(
    !devices.isPending &&
    !devices.error &&
    !variants.isPending &&
    !variants.error &&
    saleDevice &&
    saleVariant &&
    moneyPositive(salePriceMoney ?? "")
  )
  const settlementValid = Boolean(
    purchasePaymentValid &&
    salePaymentValid &&
    offsetMoney &&
    moneyPositive(offsetMoney) &&
    moneyAtLeast(buyCostMoney ?? "", offsetMoney) &&
    moneyAtLeast(salePriceMoney ?? "", offsetMoney) &&
    moneyAtLeast(purchaseOnAccount ?? "", offsetMoney) &&
    moneyAtLeast(saleOnAccount ?? "", offsetMoney)
  )
  const canPost = Boolean(
    partyValid &&
    periodValid &&
    incomingValid &&
    outgoingValid &&
    settlementValid
  )
  const stepValid = [
    partyValid,
    periodValid,
    incomingValid,
    outgoingValid,
    settlementValid,
    canPost,
  ]
  const firstInvalidPrevious = posted
    ? -1
    : stepValid.slice(0, activeStep).findIndex((valid) => !valid)

  useEffect(() => {
    if (firstInvalidPrevious < 0) return
    const frame = window.requestAnimationFrame(() => {
      setActiveStep(firstInvalidPrevious)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [firstInvalidPrevious])

  useEffect(() => {
    if (previousStepRef.current === activeStep) return
    stepHeadingRef.current?.focus()
    stepHeadingRef.current?.scrollIntoView?.({ block: "nearest" })
    previousStepRef.current = activeStep
  }, [activeStep])

  const mutation = useMutation({
    mutationFn: postTradeIn,
    onSuccess: async (view) => {
      toast.success(
        `Trade-in posted: ${view.sale.doc_number} / ${view.purchase.doc_number}`
      )
      setPosted({
        sale: { id: view.sale.id, doc_number: view.sale.doc_number },
        purchase: {
          id: view.purchase.id,
          doc_number: view.purchase.doc_number,
        },
      })
      queryClient.setQueryData(keys.document(view.sale.id), view.sale)
      queryClient.setQueryData(keys.document(view.purchase.id), view.purchase)
      void queryClient.invalidateQueries({
        queryKey: businessQueryKey(["documents"]),
      })
      void queryClient.invalidateQueries({
        queryKey: businessQueryKey(["devices"]),
      })
      void queryClient.invalidateQueries({
        queryKey: keys.party(
          view.sale.party_id ?? view.purchase.party_id ?? partyId
        ),
      })
      void queryClient.invalidateQueries({
        queryKey: keys.partyStatement(
          view.sale.party_id ?? view.purchase.party_id ?? partyId
        ),
      })
      void queryClient.invalidateQueries({
        queryKey: keys.partyOpenDocuments(
          view.sale.party_id ?? view.purchase.party_id ?? partyId,
          "receivable"
        ),
      })
      void queryClient.invalidateQueries({
        queryKey: keys.partyOpenDocuments(
          view.sale.party_id ?? view.purchase.party_id ?? partyId,
          "payable"
        ),
      })
      void queryClient.invalidateQueries({ queryKey: keys.cash })
      void queryClient.invalidateQueries({
        queryKey: businessQueryKey(["reports"]),
      })
    },
  })

  if (!canWrite) {
    return (
      <div className="flex flex-col gap-6">
        <SimpleWorkspaceHeader title="Trade-in" />
        <PermissionAlert action="post trade-in" />
      </div>
    )
  }

  function submitTradeIn() {
    if (posted || mutation.isPending) return
    if (!canPost) {
      toast.error("Complete every trade-in question before posting")
      return
    }
    const identifiers =
      identifierKind === "serial"
        ? [
            {
              identifier_type: "serial",
              value: buyImei.trim(),
              manufacturer_scope: buySerialScope.trim(),
            },
          ]
        : [buyImei, buyImei2]
            .map((value) => value.trim())
            .filter(Boolean)
            .map((value) => ({ identifier_type: "imei", value }))
    mutation.mutate({
      idempotency_key: tradeKey,
      period_id: periodId,
      party_id: partyId,
      offset_amount: parseStaffMoney(offset) ?? offset,
      purchase: {
        idempotency_key: purchaseKey,
        period_id: periodId,
        party_id: partyId,
        source: "individual",
        devices: [
          {
            variant_id: buyVariant,
            condition: "used",
            unit_cost: parseStaffMoney(buyCost) ?? buyCost,
            identifiers,
          },
        ],
        accessories: [],
        settlements: buildSettlements(purchaseSettle, true),
      },
      sale: {
        idempotency_key: saleKey,
        period_id: periodId,
        party_id: partyId,
        discount_amount: "0.00",
        lines: [
          {
            kind: "device",
            device_id: saleDeviceId,
            unit_price: parseStaffMoney(salePrice) ?? salePrice,
          },
        ],
        settlements: buildSettlements(saleSettle, true),
      },
    })
  }

  const paymentDraft =
    paymentEditor === "purchase" ? purchaseSettle : saleSettle
  const paymentValue =
    paymentEditor === "purchase" ? buyCostMoney : salePriceMoney
  const paymentValid =
    paymentEditor === "purchase" ? purchasePaymentValid : salePaymentValid
  const activeStepCopy = posted
    ? {
        title: "Trade-in posted",
        description:
          "The linked purchase and sale are complete. Open either document or start another trade-in.",
      }
    : TRADE_IN_STEPS[activeStep]

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <QuickPartySheet
        open={quickCustomerOpen}
        onOpenChange={setQuickCustomerOpen}
        origin="trade_in"
        kind="both"
        existingParties={parties.data ?? []}
        onSelected={(createdPartyId) => {
          setPartyId(createdPartyId)
          setPartySearch("")
        }}
      />
      <SimpleWorkspaceHeader title="Trade-in" />

      <section
        aria-labelledby="trade-in-question"
        className="mx-auto flex w-full max-w-3xl flex-col gap-8 pb-4 sm:gap-10 sm:pt-2"
      >
        <header className="flex items-start justify-between gap-4">
          <h2
            ref={stepHeadingRef}
            id="trade-in-question"
            dir="auto"
            tabIndex={-1}
            className="min-w-0 font-heading text-xl font-semibold text-balance outline-none sm:text-2xl"
          >
            {activeStepCopy.title}
          </h2>
          <div
            className="flex w-20 shrink-0 flex-col gap-2 rounded-xl bg-muted px-3 py-2"
            role="progressbar"
            aria-label="Trade-in progress"
            aria-valuemin={1}
            aria-valuemax={TRADE_IN_STEPS.length}
            aria-valuenow={activeStep + 1}
            aria-valuetext={`Step ${activeStep + 1} of ${TRADE_IN_STEPS.length}`}
          >
            <span
              className="text-center text-sm font-medium tabular-nums"
              aria-hidden="true"
            >
              {activeStep + 1} / {TRADE_IN_STEPS.length}
            </span>
            <span className="flex gap-1" aria-hidden="true">
              {TRADE_IN_STEPS.map((step, index) => (
                <span
                  key={step.title}
                  className={`h-1 flex-1 rounded-full transition-colors motion-reduce:transition-none ${index <= activeStep ? "bg-primary" : "bg-foreground/15"}`}
                />
              ))}
            </span>
          </div>
        </header>

        <fieldset disabled={mutation.isPending} className="min-w-0">
          {activeStep === 0 ? (
            <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
              <Field>
                <FieldLabel htmlFor="trade-party-search" className="sr-only">
                  Search eligible customers by name
                </FieldLabel>
                <InputGroup>
                  <InputGroupAddon>
                    <HugeiconsIcon icon={Search01Icon} aria-hidden="true" />
                  </InputGroupAddon>
                  <InputGroupInput
                    id="trade-party-search"
                    value={partySearch}
                    onChange={(event) => setPartySearch(event.target.value)}
                    placeholder="Search customer name"
                    autoComplete="off"
                  />
                </InputGroup>
              </Field>
              <Button
                type="button"
                variant="outline"
                className="self-start"
                onClick={() => setQuickCustomerOpen(true)}
              >
                Add trade-in customer
              </Button>
              {parties.isPending ? (
                <QueryLoading label="Loading eligible customers…" />
              ) : parties.error ? (
                <ErrorAlert
                  error={parties.error}
                  title="Customers unavailable"
                  recovery="Cannot load eligible customers. Retry before continuing."
                  onRetry={() => void parties.refetch()}
                  isRetrying={parties.isFetching}
                />
              ) : visibleParties.length ? (
                <RadioGroup
                  value={partyId}
                  onValueChange={setPartyId}
                  aria-label="Eligible customers"
                >
                  {visibleParties.map((candidate) => (
                    <label
                      key={candidate.id}
                      htmlFor={`trade-party-${candidate.id}`}
                      data-selected={candidate.id === partyId || undefined}
                      className="flex min-h-20 cursor-pointer items-center justify-between gap-4 rounded-xl border border-border px-5 py-4 transition-colors hover:bg-muted/60 data-[selected=true]:border-primary data-[selected=true]:bg-primary/8"
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-medium">
                          {candidate.display_name}
                        </span>
                        <span className="mt-1 block text-sm text-muted-foreground">
                          Customer &amp; supplier
                        </span>
                      </span>
                      <RadioGroupItem
                        id={`trade-party-${candidate.id}`}
                        value={candidate.id}
                        className="size-5 after:-inset-3"
                      />
                    </label>
                  ))}
                </RadioGroup>
              ) : (
                <Empty className="min-h-36">
                  <EmptyHeader>
                    <EmptyTitle>
                      {eligibleParties.length
                        ? "No matching customer"
                        : "No eligible customers"}
                    </EmptyTitle>
                    <EmptyDescription>
                      {eligibleParties.length
                        ? "Try a different customer name."
                        : "A trade-in customer must be active for both buying and selling."}
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              )}
              <p
                dir="auto"
                className="flex items-start gap-2 text-sm text-muted-foreground"
              >
                <HugeiconsIcon
                  icon={InformationCircleIcon}
                  size={18}
                  strokeWidth={1.8}
                  className="mt-0.5 shrink-0"
                  aria-hidden="true"
                />
                Only customers enabled for buying and selling appear here.
              </p>
            </div>
          ) : null}

          {activeStep === 1 ? (
            <div className="mx-auto flex w-full max-w-md flex-col gap-5">
              <PeriodField
                id="trade-period"
                value={periodId}
                onChange={setPeriodId}
              />
              <p dir="auto" className="text-sm text-muted-foreground">
                Both linked documents will use this period for{" "}
                {party?.display_name}.
              </p>
            </div>
          ) : null}

          {activeStep === 2 ? (
            <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
              {variants.isPending ? (
                <QueryLoading label="Loading serialized stock types…" />
              ) : variants.error ? (
                <ErrorAlert
                  error={variants.error}
                  title="Variants unavailable"
                  recovery="Cannot load serialized variants. Retry before continuing."
                  onRetry={() => void variants.refetch()}
                  isRetrying={variants.isFetching}
                />
              ) : (
                <div className="grid gap-5 sm:grid-cols-2">
                  <Field className="sm:col-span-2">
                    <FieldLabel htmlFor="trade-incoming-variant">
                      Incoming model
                    </FieldLabel>
                    <AppSelect
                      id="trade-incoming-variant"
                      value={buyVariant}
                      onChange={(next) => {
                        setBuyVariant(next)
                        setBuyImei("")
                        setBuyImei2("")
                        setBuySerialScope("")
                      }}
                      placeholder="Serialized variant"
                      options={serializedVariants.map((candidate) => ({
                        value: candidate.id,
                        label: `${candidate.sku} · ${candidate.name}`,
                      }))}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="trade-buy-cost">
                      Agreed purchase value
                    </FieldLabel>
                    <Input
                      id="trade-buy-cost"
                      inputMode="decimal"
                      value={buyCost}
                      onChange={(event) => setBuyCost(event.target.value)}
                      placeholder="0.00"
                      autoComplete="off"
                    />
                    <FieldDescription>QAR paid or owed.</FieldDescription>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="trade-incoming-identifier">
                      {identifierKind === "serial" ? "Serial" : "IMEI 1"}
                    </FieldLabel>
                    <Input
                      id="trade-incoming-identifier"
                      value={buyImei}
                      onChange={(event) => setBuyImei(event.target.value)}
                      autoComplete="off"
                    />
                  </Field>
                  {identifierKind === "serial" ? (
                    <Field className="sm:col-span-2">
                      <FieldLabel htmlFor="trade-serial-scope">
                        Manufacturer scope
                      </FieldLabel>
                      <Input
                        id="trade-serial-scope"
                        value={buySerialScope}
                        onChange={(event) =>
                          setBuySerialScope(event.target.value)
                        }
                        autoComplete="off"
                      />
                      <FieldDescription>
                        Keeps serial uniqueness scoped to the manufacturer.
                      </FieldDescription>
                    </Field>
                  ) : (
                    <Field>
                      <FieldLabel htmlFor="trade-incoming-imei-2">
                        IMEI 2
                      </FieldLabel>
                      <Input
                        id="trade-incoming-imei-2"
                        value={buyImei2}
                        onChange={(event) => setBuyImei2(event.target.value)}
                        autoComplete="off"
                      />
                      <FieldDescription>
                        Optional second IMEI on the same device.
                      </FieldDescription>
                    </Field>
                  )}
                </div>
              )}
            </div>
          ) : null}

          {activeStep === 3 ? (
            <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
              <Field>
                <FieldLabel htmlFor="trade-device-search" className="sr-only">
                  Search available devices
                </FieldLabel>
                <InputGroup>
                  <InputGroupAddon>
                    <HugeiconsIcon icon={Search01Icon} aria-hidden="true" />
                  </InputGroupAddon>
                  <InputGroupInput
                    id="trade-device-search"
                    value={deviceSearch}
                    onChange={(event) => setDeviceSearch(event.target.value)}
                    placeholder="Search model, SKU, IMEI or serial"
                    autoComplete="off"
                  />
                </InputGroup>
              </Field>
              {devices.isPending || variants.isPending ? (
                <QueryLoading label="Loading available devices…" />
              ) : devices.error || variants.error ? (
                <ErrorAlert
                  error={devices.error ?? variants.error}
                  title="Available devices unavailable"
                  recovery="Cannot load exact available devices. Retry before continuing."
                  onRetry={() => {
                    void devices.refetch()
                    void variants.refetch()
                  }}
                  isRetrying={devices.isFetching || variants.isFetching}
                />
              ) : visibleDevices.length ? (
                <div className="max-h-72 overflow-y-auto pe-1">
                  <RadioGroup
                    value={saleDeviceId}
                    onValueChange={setSaleDeviceId}
                    aria-label="Available outgoing devices"
                  >
                    {visibleDevices.map((device) => {
                      const deviceVariant = serializedVariants.find(
                        (candidate) => candidate.id === device.variant_id
                      )
                      return (
                        <label
                          key={device.id}
                          htmlFor={`trade-device-${device.id}`}
                          data-selected={
                            device.id === saleDeviceId || undefined
                          }
                          className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-border px-4 py-3 transition-colors hover:bg-muted/60 data-[selected=true]:border-primary data-[selected=true]:bg-primary/8"
                        >
                          <span className="min-w-0">
                            <span className="block truncate font-medium">
                              {deviceVariant
                                ? `${deviceVariant.sku} · ${deviceVariant.name}`
                                : "Serialized device"}
                            </span>
                            <span className="mt-1 block text-sm break-all text-muted-foreground">
                              {deviceIdentityLabel(device)}
                            </span>
                          </span>
                          <RadioGroupItem
                            id={`trade-device-${device.id}`}
                            value={device.id}
                            className="size-5 after:-inset-3"
                          />
                        </label>
                      )
                    })}
                  </RadioGroup>
                </div>
              ) : (
                <Empty className="min-h-36">
                  <EmptyHeader>
                    <EmptyTitle>No available device found</EmptyTitle>
                    <EmptyDescription>
                      {availableDevices.length
                        ? "Try a different model, SKU, IMEI, or serial."
                        : "No serialized device is currently available to sell."}
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              )}
              <Field className="max-w-sm">
                <FieldLabel htmlFor="trade-sale-price">Sale price</FieldLabel>
                <Input
                  id="trade-sale-price"
                  inputMode="decimal"
                  value={salePrice}
                  onChange={(event) => setSalePrice(event.target.value)}
                  placeholder="0.00"
                  autoComplete="off"
                />
                <FieldDescription>
                  QAR charged to the customer.
                </FieldDescription>
              </Field>
            </div>
          ) : null}

          {activeStep === 4 ? (
            <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
              <RecordPanel divided>
                <div className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
                  <div>
                    <p className="font-medium">Incoming purchase payment</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {settlementSummary(purchaseSettle)} ·{" "}
                      <MoneyText value={purchaseTender ?? "0.00"} /> of{" "}
                      <MoneyText value={buyCostMoney ?? "0.00"} />
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant={purchasePaymentValid ? "outline" : "default"}
                    onClick={() => setPaymentEditor("purchase")}
                  >
                    {purchasePaymentValid ? "Edit payment" : "Set payment"}
                  </Button>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
                  <div>
                    <p className="font-medium">Outgoing sale payment</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {settlementSummary(saleSettle)} ·{" "}
                      <MoneyText value={saleTender ?? "0.00"} /> of{" "}
                      <MoneyText value={salePriceMoney ?? "0.00"} />
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant={salePaymentValid ? "outline" : "default"}
                    onClick={() => setPaymentEditor("sale")}
                  >
                    {salePaymentValid ? "Edit payment" : "Set payment"}
                  </Button>
                </div>
              </RecordPanel>
              <Field className="max-w-sm">
                <FieldLabel htmlFor="trade-offset">Applied amount</FieldLabel>
                <Input
                  id="trade-offset"
                  inputMode="decimal"
                  value={offset}
                  onChange={(event) => setOffset(event.target.value)}
                  placeholder="0.00"
                  autoComplete="off"
                />
                <FieldDescription>
                  Must be positive and no more than either value or either
                  on-account amount.
                </FieldDescription>
              </Field>
              <p
                dir="auto"
                className="flex items-start gap-2 text-sm text-muted-foreground"
              >
                <HugeiconsIcon
                  icon={InformationCircleIcon}
                  size={18}
                  strokeWidth={1.8}
                  className="mt-0.5 shrink-0"
                  aria-hidden="true"
                />
                Purchase and sale payments stay separate. The applied amount
                links only their on-account portions.
              </p>
            </div>
          ) : null}

          {activeStep === 5 && posted ? (
            <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
              <Alert>
                <AlertTitle>Trade-in posted</AlertTitle>
                <AlertDescription>
                  Sale {posted.sale.doc_number} and purchase{" "}
                  {posted.purchase.doc_number} posted separately.
                </AlertDescription>
                <div className="flex flex-wrap gap-2">
                  <Button
                    render={<a href={`/documents/${posted.sale.id}`} />}
                    type="button"
                    size="sm"
                    variant="outline"
                  >
                    View sale
                  </Button>
                  <Button
                    render={<a href={`/documents/${posted.purchase.id}`} />}
                    type="button"
                    size="sm"
                    variant="outline"
                  >
                    View purchase
                  </Button>
                </div>
              </Alert>
              <Button
                type="button"
                size="lg"
                className="self-end"
                onClick={resetDraft}
              >
                Start another trade-in
              </Button>
            </div>
          ) : null}

          {activeStep === 5 && !posted ? (
            <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
              <PostingReview
                items={[
                  { label: "Customer", value: party?.display_name ?? "—" },
                  {
                    label: "Period",
                    value: period
                      ? `${period.name} · ${period.starts_on}`
                      : "—",
                  },
                  {
                    label: "Incoming device",
                    value: variant ? `${variant.sku} · ${variant.name}` : "—",
                  },
                  {
                    label: "Incoming identifier",
                    value:
                      identifierKind === "serial"
                        ? `${buyImei}${buySerialScope ? ` · ${buySerialScope}` : ""}`
                        : [buyImei, buyImei2].filter(Boolean).join(" / ") ||
                          "—",
                  },
                  {
                    label: "Purchase value",
                    value: buyCostMoney ? (
                      <MoneyText value={buyCostMoney} />
                    ) : (
                      "—"
                    ),
                  },
                  {
                    label: "Outgoing device",
                    value: saleVariant
                      ? `${saleVariant.sku} · ${saleVariant.name}`
                      : "Serialized device",
                  },
                  {
                    label: "Outgoing identifier",
                    value: saleDevice ? deviceIdentityLabel(saleDevice) : "—",
                  },
                  {
                    label: "Sale value",
                    value: salePriceMoney ? (
                      <MoneyText value={salePriceMoney} />
                    ) : (
                      "—"
                    ),
                  },
                  {
                    label: "Incoming payment",
                    value: (
                      <SettlementReview
                        label="Incoming payment"
                        draft={purchaseSettle}
                        total={purchaseTender ?? "0.00"}
                        appliedAmount={offsetMoney ?? "0.00"}
                      />
                    ),
                  },
                  {
                    label: "Outgoing payment",
                    value: (
                      <SettlementReview
                        label="Outgoing payment"
                        draft={saleSettle}
                        total={saleTender ?? "0.00"}
                        appliedAmount={offsetMoney ?? "0.00"}
                      />
                    ),
                  },
                  {
                    label: "Applied amount",
                    value: offsetMoney ? (
                      <MoneyText value={offsetMoney} />
                    ) : (
                      "—"
                    ),
                  },
                  {
                    label: "Checks",
                    value: canPost ? (
                      <Badge variant="secondary">Ready</Badge>
                    ) : (
                      <Badge variant="outline">Needs attention</Badge>
                    ),
                  },
                ]}
                warning={
                  <p dir="auto" className="text-sm text-muted-foreground">
                    Posting creates a separate purchase and sale, then links the
                    applied on-account amount. Posting is confirmed before stock
                    and ledger change.
                  </p>
                }
              />
              {mutation.error ? <ErrorAlert error={mutation.error} /> : null}
              <Button
                type="button"
                size="lg"
                className="self-end"
                disabled={mutation.isPending || !canPost}
                onClick={submitTradeIn}
              >
                {mutation.isPending ? (
                  <>
                    <Spinner data-icon="inline-start" />
                    Posting…
                  </>
                ) : (
                  "Post trade-in"
                )}
              </Button>
              <p dir="auto" className="text-xs text-muted-foreground">
                Safe retry keeps the same request identity until the posted
                result is confirmed.
              </p>
            </div>
          ) : null}
        </fieldset>

        {!posted ? (
          <TaskActionBar layout="trade-in">
            {activeStep === 0 ? (
              <Button type="button" variant="secondary" onClick={resetDraft}>
                Cancel
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                disabled={mutation.isPending}
                onClick={() => setActiveStep((step) => Math.max(0, step - 1))}
              >
                Back
              </Button>
            )}
            <span className="flex-1" />
            {activeStep < TRADE_IN_STEPS.length - 1 ? (
              <Button
                type="button"
                size="lg"
                disabled={mutation.isPending || !stepValid[activeStep]}
                aria-describedby={
                  stepValid[activeStep] ? undefined : "trade-step-hint"
                }
                onClick={() =>
                  setActiveStep((step) =>
                    Math.min(TRADE_IN_STEPS.length - 1, step + 1)
                  )
                }
              >
                Continue
                <HugeiconsIcon
                  icon={ArrowRight02Icon}
                  size={18}
                  strokeWidth={1.8}
                  data-icon="inline-end"
                  aria-hidden="true"
                />
              </Button>
            ) : null}
          </TaskActionBar>
        ) : null}
        {!posted &&
        !stepValid[activeStep] &&
        activeStep < TRADE_IN_STEPS.length - 1 ? (
          <p id="trade-step-hint" className="sr-only">
            Complete the current question before continuing.
          </p>
        ) : null}
      </section>

      <FormSheet
        open={paymentEditor !== null}
        onOpenChange={(open) => !open && setPaymentEditor(null)}
        title={
          paymentEditor === "purchase"
            ? "Incoming purchase payment"
            : "Outgoing sale payment"
        }
        description={
          paymentEditor === "purchase"
            ? "Record how the shop pays or owes the agreed purchase value."
            : "Record how the customer pays or owes the agreed sale value."
        }
        size="lg"
        footer={
          <div className="flex w-full items-center justify-between gap-3">
            <span className="text-sm text-muted-foreground">
              <MoneyText
                value={
                  paymentEditor === "purchase"
                    ? (purchaseTender ?? "0.00")
                    : (saleTender ?? "0.00")
                }
              />{" "}
              of <MoneyText value={paymentValue ?? "0.00"} />
            </span>
            <Button
              type="button"
              disabled={!paymentValid}
              onClick={() => setPaymentEditor(null)}
            >
              Done
            </Button>
          </div>
        }
      >
        {paymentEditor ? (
          <SettlementFields
            idPrefix={`trade-${paymentEditor}`}
            value={paymentDraft}
            onChange={
              paymentEditor === "purchase" ? setPurchaseSettle : setSaleSettle
            }
            allowOnAccount
            showCashSession
          />
        ) : null}
      </FormSheet>
    </div>
  )
}

import { useMemo, useState, type FormEvent, type ReactNode } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { CardExchange01Icon } from "@hugeicons/core-free-icons"
import { toast } from "@/lib/toast"

import { AppSelect } from "@/components/app-select"
import { periodOptionLabel } from "@/lib/period-label"
import { DeviceIdentifierInput } from "@/components/device-identifier-input"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert } from "@/components/query-state"
import { RecordAddFooter } from "@/components/record-add-sheet"
import {
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { SettlementFields } from "@/components/settlement-fields"
import { Button } from "@/components/ui/button"
import { FieldDescription, FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import {
  fetchAllDevices,
  fetchOpenPeriods,
  fetchParties,
  fetchVariants,
  postTradeIn,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { isDefiniteRejection } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import {
  moneyAtLeast,
  moneyEqual,
  moneyPositive,
  parseStaffMoney,
} from "@/lib/money"
import { can } from "@/lib/permissions"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import {
  buildSettlements,
  EMPTY_SETTLEMENT,
  hasValidSettlements,
  settlementsDraftTotal,
  type SettlementDraft,
} from "@/lib/settlement"
import type { LabelCode } from "@/lib/label-codes"
import type { TradeInView } from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { useBusinessToday } from "@/lib/use-business-today"
import { useDefaultPeriod } from "@/lib/use-default-period"

import { keepEnterFromPosting } from "@/lib/keep-enter-from-posting"
import {
  useVariantTitle,
  variantOptionLabel,
} from "@/features/purchases/use-variant-title"
import { readBoxLabel } from "@/features/purchases/box-label"

import { TradeInCustomerPicker, TradeInDevicePicker } from "./trade-in-pickers"

function settlementTyped(draft: SettlementDraft) {
  return [
    draft.cash,
    draft.card,
    draft.terminal_reference,
    draft.bank,
    draft.on_account,
  ].some((value) => value.trim() !== "")
}

/**
 * A new trade-in inside the trade-in sheet itself, as one sheet of rows:
 * the customer (active, and also a supplier), the device bought from them
 * with its IMEI or serial number and agreed value, how the shop pays it,
 * the device they take with its sale price, how they pay it, and the
 * amount applied between the two on-account parts. The accounting period
 * follows today and only shows when it cannot be chosen on its own.
 * Errors show after the first Save; saving posts the linked purchase and
 * sale at once (with their idempotency keys) and hands the result to the
 * sheet, which then shows the saved trade-in.
 */
export function useTradeInAdd({
  active,
  onSaved,
}: {
  /** The sheet is open on the add form. */
  active: boolean
  onSaved: (view: TradeInView) => void
}) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const parties = useQuery({
    queryKey: keys.parties,
    queryFn: fetchParties,
    enabled: active,
  })
  const periods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
    enabled: active,
  })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
    enabled: active,
  })
  const itemTitle = useVariantTitle(active)
  const devices = useQuery({
    queryKey: keys.devices("available"),
    // Read past the old 200-device cap; a list still cut says so below.
    queryFn: ({ signal }) =>
      fetchAllDevices({ status: "available" }, { signal }),
    enabled: active,
  })
  const [submitted, setSubmitted] = useState(false)
  const [periodId, setPeriodId] = useState("")
  const [partyId, setPartyId] = useState("")
  const [offset, setOffset] = useState("")
  const [memo, setMemo] = useState("")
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

  // A trade-in posts at the shop's business date: preselect the one open
  // period that holds it, and keep it changeable.
  const today = useBusinessToday({ enabled: active })
  const periodDefault = useDefaultPeriod({
    periods: periods.data,
    effectiveDate: today,
    value: periodId,
    onChange: setPeriodId,
  })

  const eligibleParties = useMemo(
    () =>
      (parties.data ?? []).filter(
        (party) => party.is_active && party.is_customer && party.is_supplier
      ),
    [parties.data]
  )
  const serializedVariants = useMemo(
    () =>
      (variants.data ?? []).filter(
        (variant) => variant.is_active && variant.tracking_mode === "serialized"
      ),
    [variants.data]
  )
  const availableDevices = useMemo(
    () =>
      (devices.data?.devices ?? []).filter(
        (device) => device.status === "available"
      ),
    [devices.data]
  )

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
  // Every check reads the loaded customer, period, model and device, never
  // a kept id: one that disappears on a refresh blocks saving again.
  const partyValid = Boolean(!parties.isPending && !parties.error && party)
  const periodValid = Boolean(!periods.isPending && !periods.error && period)
  // A dual-SIM phone has two different IMEIs.
  const sameImeiTwice =
    identifierKind !== "serial" &&
    Boolean(buyImei2.trim()) &&
    buyImei2.trim() === buyImei.trim()
  const incomingValid = Boolean(
    !variants.isPending &&
    !variants.error &&
    variant &&
    buyImei.trim() &&
    (identifierKind !== "serial" || buySerialScope.trim()) &&
    !sameImeiTwice &&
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
  const offsetValid = Boolean(
    offsetMoney &&
    moneyPositive(offsetMoney) &&
    moneyAtLeast(buyCostMoney ?? "", offsetMoney) &&
    moneyAtLeast(salePriceMoney ?? "", offsetMoney) &&
    moneyAtLeast(purchaseOnAccount ?? "", offsetMoney) &&
    moneyAtLeast(saleOnAccount ?? "", offsetMoney)
  )
  const settlementValid = Boolean(
    purchasePaymentValid && salePaymentValid && offsetValid
  )
  const canPost = Boolean(
    partyValid &&
    periodValid &&
    incomingValid &&
    outgoingValid &&
    settlementValid
  )

  const problems = {
    party: party ? undefined : "Choose a customer who is also a supplier.",
    period: period ? undefined : "Choose an open accounting period.",
    model: variant ? undefined : "Choose the model.",
    identifier: buyImei.trim()
      ? undefined
      : identifierKind === "serial"
        ? "Enter the serial number."
        : "Enter the IMEI.",
    secondImei: sameImeiTwice
      ? "IMEI 1 and IMEI 2 are the same. Enter the second IMEI."
      : undefined,
    brand:
      identifierKind !== "serial" || buySerialScope.trim()
        ? undefined
        : "Enter the brand.",
    buyCost: moneyPositive(buyCostMoney ?? "")
      ? undefined
      : "Enter the agreed value.",
    purchasePayment: purchasePaymentValid
      ? undefined
      : "The payments must add up to the agreed value.",
    saleDevice:
      saleDevice && saleVariant ? undefined : "Choose a device in stock.",
    salePrice: moneyPositive(salePriceMoney ?? "")
      ? undefined
      : "Enter the sale price.",
    salePayment: salePaymentValid
      ? undefined
      : "The payments must add up to the sale price.",
    offset: offsetValid
      ? undefined
      : "Enter an amount above zero, up to the on-account amount on both sides.",
  }
  const shown = (problem: string | undefined) =>
    submitted ? problem : undefined

  function reset() {
    setSubmitted(false)
    setPeriodId("")
    periodDefault.reset()
    setPartyId("")
    setOffset("")
    setMemo("")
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
    mutation.reset()
  }

  const mutation = useMutation({
    mutationFn: postTradeIn,
    onSuccess: (view) => {
      queryClient.setQueryData(keys.document(view.sale.id), view.sale)
      queryClient.setQueryData(keys.document(view.purchase.id), view.purchase)
      // Both documents move stock, the till, balances and reports. The parties
      // prefix covers the customer's statement and open documents.
      void refreshAfterPosting(queryClient).then((refreshed) => {
        if (!refreshed)
          toast.warning(
            "Trade-in saved. Reload the page to see the latest details."
          )
      })
      onSaved(view)
      reset()
    },
  })
  const pending = mutation.isPending

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitted(true)
    if (pending || !canPost) return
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
      memo: memo.trim() || undefined,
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

  type FieldProps = {
    id: string
    disabled: boolean
    "aria-invalid"?: true
    "aria-describedby"?: string
  }
  /** One row with its error under the field once Save was pressed. */
  const row = (props: {
    id: string
    label: string
    problem?: string
    children: (field: FieldProps) => ReactNode
  }) => {
    const problem = shown(props.problem)
    return (
      <RecordFieldRow
        label={props.label}
        htmlFor={props.id}
        invalid={Boolean(problem)}
      >
        {props.children({
          id: props.id,
          disabled: pending,
          "aria-invalid": problem ? true : undefined,
          "aria-describedby": problem ? `${props.id}-error` : undefined,
        })}
        {problem ? (
          <FieldError id={`${props.id}-error`}>{problem}</FieldError>
        ) : null}
      </RecordFieldRow>
    )
  }
  const moneyInput =
    (value: string, onChange: (value: string) => void) =>
    (field: FieldProps) => (
      <Input
        {...field}
        inputMode="decimal"
        autoComplete="off"
        placeholder="0.00"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    )
  const textInput =
    (value: string, onChange: (value: string) => void, maxLength?: number) =>
    (field: FieldProps) => (
      <Input
        {...field}
        autoComplete="off"
        dir="auto"
        maxLength={maxLength}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    )

  /** IMEI or serial entry with Scan, Paste and Copy, as purchases have. */
  const identifierInput =
    (
      label: string,
      kind: "imei" | "serial",
      value: string,
      onChange: (value: string) => void,
      onLabel?: (codes: LabelCode[]) => void
    ) =>
    (field: FieldProps) => (
      <DeviceIdentifierInput
        id={field.id}
        label={label}
        kind={kind}
        value={value}
        onChange={onChange}
        invalid={Boolean(field["aria-invalid"])}
        describedBy={field["aria-describedby"]}
        disabled={field.disabled}
        onLabel={onLabel}
      />
    )
  /** A box label fills IMEI 1 and IMEI 2, or the serial, at once. */
  function fillFromLabel(codes: LabelCode[]) {
    const read = readBoxLabel(
      codes,
      identifierKind === "serial" ? "serial" : "imei"
    )
    if (read?.serial) setBuyImei(read.serial)
    if (read?.imeis) {
      setBuyImei(read.imeis.first)
      setBuyImei2(read.imeis.second)
    }
  }

  const showPeriod = !periodId || !periodDefault.isDefault
  const purchaseProblem = shown(problems.purchasePayment)
  const saleProblem = shown(problems.salePayment)

  const body = (
    <div className="contents" onKeyDown={keepEnterFromPosting}>
      <RecordSections>
        <RecordFieldSection title="Customer">
          {parties.error ? (
            <ErrorAlert
              error={parties.error}
              title="Customers unavailable"
              recovery="Customers could not be loaded. Try again before saving."
              onRetry={() => void parties.refetch()}
              isRetrying={parties.isFetching}
            />
          ) : (
            row({
              id: "trade-in-customer",
              label: "Customer",
              problem: problems.party,
              children: (field) => (
                <TradeInCustomerPicker
                  id={field.id}
                  value={partyId}
                  onChange={setPartyId}
                  eligible={eligibleParties}
                  parties={parties.data ?? []}
                  canAdd={can(user, "party_write")}
                  disabled={field.disabled || parties.isPending}
                  invalid={Boolean(field["aria-invalid"])}
                  describedBy={field["aria-describedby"]}
                />
              ),
            })
          )}
          {periods.error ? (
            <ErrorAlert
              error={periods.error}
              title="Accounting period status unavailable"
              recovery="Cannot load the accounting periods. Try again before saving."
              onRetry={() => void periods.refetch()}
              isRetrying={periods.isFetching}
            />
          ) : showPeriod && !periods.isPending ? (
            row({
              id: "trade-in-period",
              label: "Accounting period",
              problem: problems.period,
              children: (field) => (
                <AppSelect
                  id={field.id}
                  value={periodId}
                  onChange={(next) => {
                    periodDefault.markTouched()
                    setPeriodId(next)
                  }}
                  disabled={field.disabled}
                  aria-invalid={field["aria-invalid"]}
                  aria-describedby={field["aria-describedby"]}
                  placeholder="Open period"
                  options={(periods.data ?? []).map((choice) => ({
                    value: choice.id,
                    label: periodOptionLabel(choice),
                  }))}
                />
              ),
            })
          ) : null}
        </RecordFieldSection>

        <RecordFieldSection title="Device bought">
          {variants.error ? (
            <ErrorAlert
              error={variants.error}
              title="Devices unavailable"
              recovery="Devices could not be loaded. Try again before saving."
              onRetry={() => void variants.refetch()}
              isRetrying={variants.isFetching}
            />
          ) : (
            <>
              {row({
                id: "trade-in-model",
                label: "Model",
                problem: problems.model,
                children: (field) => (
                  <AppSelect
                    id={field.id}
                    value={buyVariant}
                    onChange={(next) => {
                      setBuyVariant(next)
                      setBuyImei("")
                      setBuyImei2("")
                      setBuySerialScope("")
                    }}
                    disabled={field.disabled || variants.isPending}
                    aria-invalid={field["aria-invalid"]}
                    aria-describedby={field["aria-describedby"]}
                    placeholder={variants.isPending ? "Loading…" : "Device"}
                    options={serializedVariants.map((candidate) => ({
                      value: candidate.id,
                      label: variantOptionLabel(
                        itemTitle(candidate),
                        candidate
                      ),
                    }))}
                  />
                ),
              })}
              {row({
                id: "trade-in-identifier",
                label: identifierKind === "serial" ? "Serial number" : "IMEI 1",
                problem: problems.identifier,
                children: identifierInput(
                  identifierKind === "serial" ? "Serial number" : "IMEI 1",
                  identifierKind === "serial" ? "serial" : "imei",
                  buyImei,
                  setBuyImei,
                  fillFromLabel
                ),
              })}
              {identifierKind === "serial"
                ? row({
                    id: "trade-in-brand",
                    label: "Brand",
                    problem: problems.brand,
                    children: textInput(buySerialScope, setBuySerialScope),
                  })
                : row({
                    id: "trade-in-imei-2",
                    label: "IMEI 2",
                    problem: problems.secondImei,
                    children: identifierInput(
                      "IMEI 2",
                      "imei",
                      buyImei2,
                      setBuyImei2
                    ),
                  })}
              {row({
                id: "trade-in-buy-value",
                label: "Agreed value",
                problem: problems.buyCost,
                children: moneyInput(buyCost, setBuyCost),
              })}
            </>
          )}
        </RecordFieldSection>

        <RecordFieldSection title="Paid to customer">
          <SettlementFields
            idPrefix="trade-purchase"
            value={purchaseSettle}
            onChange={setPurchaseSettle}
            allowOnAccount
            showCashSession
          />
          {purchaseProblem ? <FieldError>{purchaseProblem}</FieldError> : null}
        </RecordFieldSection>

        <RecordFieldSection title="Device sold">
          {devices.error ? (
            <ErrorAlert
              error={devices.error}
              title="Devices in stock unavailable"
              recovery="Devices in stock could not be loaded. Try again before saving."
              onRetry={() => void devices.refetch()}
              isRetrying={devices.isFetching}
            />
          ) : (
            row({
              id: "trade-in-sale-device",
              label: "Device",
              problem: problems.saleDevice,
              children: (field) => (
                <>
                  <TradeInDevicePicker
                    id={field.id}
                    value={saleDeviceId}
                    onChange={setSaleDeviceId}
                    devices={availableDevices}
                    variants={serializedVariants}
                    itemTitle={itemTitle}
                    disabled={
                      field.disabled || devices.isPending || variants.isPending
                    }
                    invalid={Boolean(field["aria-invalid"])}
                    describedBy={field["aria-describedby"]}
                  />
                  {devices.data && !devices.data.complete ? (
                    <FieldDescription>
                      Only the first {availableDevices.length} devices in stock
                      are listed.
                    </FieldDescription>
                  ) : null}
                </>
              ),
            })
          )}
          {row({
            id: "trade-in-sale-price",
            label: "Sale price",
            problem: problems.salePrice,
            children: moneyInput(salePrice, setSalePrice),
          })}
        </RecordFieldSection>

        <RecordFieldSection title="Paid by customer">
          <SettlementFields
            idPrefix="trade-sale"
            value={saleSettle}
            onChange={setSaleSettle}
            allowOnAccount
            showCashSession
          />
          {saleProblem ? <FieldError>{saleProblem}</FieldError> : null}
        </RecordFieldSection>

        <RecordFieldSection title="Applied between them">
          {row({
            id: "trade-in-offset",
            label: "Applied amount",
            problem: problems.offset,
            children: (field) => (
              <>
                {moneyInput(offset, setOffset)(field)}
                {shown(problems.offset) ? null : (
                  <FieldDescription>
                    Links the on-account parts of both sides.
                  </FieldDescription>
                )}
              </>
            ),
          })}
          {row({
            id: "trade-in-memo",
            label: "Note",
            children: textInput(memo, setMemo, 500),
          })}
        </RecordFieldSection>

        {mutation.error ? (
          <ErrorAlert error={mutation.error} title="Not saved" />
        ) : null}
      </RecordSections>
    </div>
  )

  const dirty = Boolean(
    partyId ||
    buyVariant ||
    buyCost.trim() ||
    buyImei.trim() ||
    buyImei2.trim() ||
    buySerialScope.trim() ||
    saleDeviceId ||
    salePrice.trim() ||
    offset.trim() ||
    memo.trim() ||
    settlementTyped(purchaseSettle) ||
    settlementTyped(saleSettle)
  )

  return {
    /** The FormSheet settings for the add form. */
    sheet: {
      title: "New trade-in",
      icon: CardExchange01Icon,
      dirty,
      pending,
      form: { onSubmit: submit, noValidate: true },
      footer: (
        <RecordAddFooter
          summary={
            <>
              Bought <MoneyText value={buyCostMoney ?? "0.00"} /> · Sold{" "}
              <MoneyText value={salePriceMoney ?? "0.00"} />
            </>
          }
        >
          <Button type="submit" disabled={pending}>
            {pending ? (
              <>
                <Spinner data-icon="inline-start" />
                Saving…
              </>
            ) : (
              "Save trade-in"
            )}
          </Button>
        </RecordAddFooter>
      ),
    },
    body,
    // After a save whose outcome is unknown, closing keeps the draft and its
    // keys, so saving again replays the same trade-in instead of a new one.
    reset: () => {
      if (mutation.isError && !isDefiniteRejection(mutation.error)) return
      reset()
    },
  }
}

import {
  PostingDateFields,
  PostingDateNotice,
} from "@/components/posting-date-fields"
import { useTransactionDate } from "@/lib/use-transaction-date"
import { useBusinessAction } from "@/lib/use-business-action"
import { useRetainedPostingGuard } from "@/components/command-palette/retained-posting-guard"
import { StepFlow, StepPanel } from "@/components/step-flow"
import { useEffect, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "@/lib/toast"

import { AccountField } from "@/components/account-field"
import { AppSelect } from "@/components/app-select"
import { errorMessage } from "@/components/form-utils"
import { PeriodField } from "@/components/period-field"
import { PostingReview } from "@/components/posting-review"
import { SectionTitle } from "@/components/workspace-heading"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  fetchParties,
  fetchVariantUnitProfiles,
  fetchVariants,
  postOpening,
  validateCatalogConversion,
} from "@/lib/api"
import { useIdempotencyKey } from "@/lib/idempotency"
import { isDefiniteRejection } from "@/lib/http"
import { UNCERTAIN_OUTCOME_MESSAGE } from "@/lib/plain-messages"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import { parseStaffMoney, quantityPositive, zeroMoney } from "@/lib/money"
import {
  journalAmount,
  positiveAmount,
  validJournalSide,
} from "./accounting-model"

type DeviceCondition = "new" | "used" | "refurbished"

const DEVICE_CONDITIONS: { value: DeviceCondition; label: string }[] = [
  { value: "new", label: "New" },
  { value: "used", label: "Used" },
  { value: "refurbished", label: "Refurbished" },
]

function isDeviceCondition(value: string): value is DeviceCondition {
  return DEVICE_CONDITIONS.some((option) => option.value === value)
}

type OpeningAttempt = Readonly<{
  command: Readonly<Record<string, unknown>>
  uncertain: boolean
  posted?: boolean
}>

export function OpeningPanel({
  onBusyChange,
}: { onBusyChange?: (busy: boolean) => void } = {}) {
  const businessAction = useBusinessAction()
  const queryClient = useQueryClient()

  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
  })
  const unitProfiles = useQuery({
    queryKey: keys.catalogUnitProfiles,
    queryFn: fetchVariantUnitProfiles,
  })
  const parties = useQuery({ queryKey: keys.parties, queryFn: fetchParties })
  const [periodId, setPeriodId] = useState("")
  const [a1, setA1] = useState("")
  const [d1, setD1] = useState(zeroMoney)
  const [c1, setC1] = useState(zeroMoney)
  const [p1, setP1] = useState("")
  const [a2, setA2] = useState("")
  const [d2, setD2] = useState(zeroMoney)
  const [c2, setC2] = useState(zeroMoney)
  const [p2, setP2] = useState("")
  const [deviceVariant, setDeviceVariant] = useState("")
  const [deviceCondition, setDeviceCondition] = useState<DeviceCondition>("new")
  // IMEI 1, or the serial number when the device is tracked by serial.
  const [identifier, setIdentifier] = useState("")
  const [imei2, setImei2] = useState("")
  const [serialMaker, setSerialMaker] = useState("")
  const [deviceCost, setDeviceCost] = useState("")
  const [accVariant, setAccVariant] = useState("")
  const [accPackId, setAccPackId] = useState("")
  const [accQty, setAccQty] = useState("")
  const [accCost, setAccCost] = useState("")
  const openingKey = useIdempotencyKey("ob")
  const [postError, setPostError] = useState<string | null>(null)
  const transactionDate = useTransactionDate(periodId, {
    workflow: "opening",
    variantIds: [deviceVariant, accVariant].filter(Boolean),
  })
  const [pending, setPending] = useState(false)
  const attempt = useRef<OpeningAttempt | null>(null)
  const [uncertain, setUncertain] = useState(false)
  useRetainedPostingGuard(
    () => attempt.current !== null && attempt.current.posted !== true
  )
  useEffect(() => {
    onBusyChange?.(pending || uncertain)
  }, [pending, uncertain, onBusyChange])
  // Leaving mid-save must not leave the view tabs locked.
  useEffect(() => () => onBusyChange?.(false), [onBusyChange])
  const [postedOpeningNumber, setPostedOpeningNumber] = useState<string | null>(
    null
  )

  // The server requires the identifier kind the device is set up with.
  const identifierKind: "imei" | "serial" =
    variants.data?.find((variant) => variant.id === deviceVariant)
      ?.required_identifier_kind === "serial"
      ? "serial"
      : "imei"
  const sameImeiTwice =
    identifierKind === "imei" &&
    identifier.trim() !== "" &&
    imei2.trim() === identifier.trim()
  const deviceIdentified =
    identifier.trim() !== "" &&
    (identifierKind === "serial" ? serialMaker.trim() !== "" : !sameImeiTwice)
  const stockSummary =
    deviceVariant || accVariant
      ? [
          deviceVariant ? `1 ${deviceCondition} device` : null,
          accVariant ? "1 accessory line" : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : "No stock intake"
  const selectedAccessoryProfile = (unitProfiles.data ?? []).find(
    (profile) => profile.variant_id === accVariant
  )
  const selectedAccessoryPacks = (selectedAccessoryProfile?.packs ?? []).filter(
    (pack) => pack.is_active
  )
  const selectedAccessoryPack = selectedAccessoryPacks.find(
    (pack) => pack.id === accPackId
  )
  const selectedAccessoryUnit =
    variants.data?.find((variant) => variant.id === accVariant)
      ?.base_unit_symbol ?? selectedAccessoryProfile?.base_unit_symbol
  const glCount = [a1, a2].filter(Boolean).length

  /**
   * Posts the opening. The first attempt freezes the exact command, key
   * included. After an unknown outcome Retry resends that command unchanged
   * and the fields stay locked, so edits or a remount can never post a second
   * opening under a new key. A definite rejection releases it for editing.
   */
  async function submitOpening() {
    if (pending || attempt.current?.posted) return
    let current = attempt.current
    setPostError(null)
    if (!current && !transactionDate.canPost) return
    setPending(true)
    try {
      if (!current) {
        if (accVariant && accQty && accCost && accPackId) {
          await validateCatalogConversion({
            pack_version_id: accPackId,
            quantity: accQty.trim(),
          })
        }
        current = {
          uncertain: false,
          command: Object.freeze({
            ...transactionDate.prepare(),
            idempotency_key: openingKey.key,
            period_id: periodId,
            devices:
              deviceVariant && identifier.trim() && deviceCost
                ? [
                    {
                      variant_id: deviceVariant,
                      condition: deviceCondition,
                      unit_cost: parseStaffMoney(deviceCost) ?? deviceCost,
                      identifiers:
                        identifierKind === "serial"
                          ? [
                              {
                                identifier_type: "serial",
                                value: identifier.trim(),
                                manufacturer_scope: serialMaker.trim(),
                              },
                            ]
                          : [identifier, imei2]
                              .map((value) => value.trim())
                              .filter(Boolean)
                              .map((value) => ({
                                identifier_type: "imei",
                                value,
                              })),
                    },
                  ]
                : [],
            accessories:
              accVariant && accQty && accCost
                ? [
                    {
                      variant_id: accVariant,
                      quantity: accQty.trim(),
                      unit_cost: parseStaffMoney(accCost) ?? accCost,
                      ...(accPackId ? { pack_version_id: accPackId } : {}),
                    },
                  ]
                : [],
            lines: [
              {
                account_id: a1,
                debit: journalAmount(d1) ?? d1,
                credit: journalAmount(c1) ?? c1,
                party_id: p1 || null,
              },
              {
                account_id: a2,
                debit: journalAmount(d2) ?? d2,
                credit: journalAmount(c2) ?? c2,
                party_id: p2 || null,
              },
            ].filter((line) => line.account_id),
          }),
        }
        attempt.current = current
      }
      const sent = current
      const document = await businessAction(() => postOpening(sent.command))
      attempt.current = { ...sent, posted: true }
      setUncertain(false)
      transactionDate.reset()
      void transactionDate.refresh()
      openingKey.rotate()
      setPostedOpeningNumber(document.doc_number)
      toast.success(`Opening ${document.doc_number}`)
      // Opening stock and balances change inventory, reports and Home totals.
      void refreshAfterPosting(queryClient).then((refreshed) => {
        if (!refreshed)
          toast.warning(
            "Opening balances posted. Reload the page to see the latest details."
          )
      })
    } catch (error) {
      if (current) {
        const keep = current.uncertain || !isDefiniteRejection(error)
        attempt.current = keep ? { ...current, uncertain: true } : null
        setUncertain(keep)
      }
      setPostError(errorMessage(error))
      void transactionDate.refresh()
      toast.error(errorMessage(error))
    } finally {
      setPending(false)
    }
  }

  if (postedOpeningNumber) {
    return (
      <section className="flex flex-col gap-4">
        <header className="flex flex-col gap-1">
          <SectionTitle>Opening balances posted</SectionTitle>
          <p className="text-sm text-muted-foreground">
            Document {postedOpeningNumber} now sets the posted stock and ledger
            opening.
          </p>
        </header>
        <Button
          type="button"
          onClick={() => {
            attempt.current = null
            setPostedOpeningNumber(null)
          }}
        >
          Post another opening
        </Button>
      </section>
    )
  }

  return (
    <section className="flex flex-col gap-4">
      <StepFlow
        finalAction={
          <Button
            type="button"
            disabled={pending || (!uncertain && !transactionDate.canPost)}
            onClick={submitOpening}
          >
            {pending ? (
              <>
                <Spinner data-icon="inline-start" />
                Posting…
              </>
            ) : uncertain ? (
              "Retry opening"
            ) : (
              "Post opening"
            )}
          </Button>
        }
        key={openingKey.key}
        pending={pending || uncertain}
        steps={[
          {
            title: "Opening stock",
            description:
              "Choose the period and enter any opening inventory. Leave stock fields empty if there is none.",
            valid: Boolean(
              periodId &&
              (!(deviceVariant || identifier || imei2 || deviceCost) ||
                (deviceVariant &&
                  deviceIdentified &&
                  positiveAmount(deviceCost))) &&
              (!(accVariant || accQty || accCost) ||
                (accVariant &&
                  quantityPositive(accQty) &&
                  positiveAmount(accCost)))
            ),
            hint: sameImeiTwice
              ? "IMEI 1 and IMEI 2 are the same. Enter the second IMEI."
              : identifierKind === "serial" &&
                  identifier.trim() &&
                  !serialMaker.trim()
                ? "A serial number needs the make or brand it belongs to."
                : "Choose an accounting period and complete each selected stock item with a quantity and cost above zero.",
          },
          {
            title: "Opening balances",
            description:
              "Enter the balancing accounts and customers or suppliers. Stock value comes from the previous step.",
            valid: Boolean(
              (glCount > 0 || deviceVariant || accVariant) &&
              (!a1 || validJournalSide(d1, c1)) &&
              (!a2 || validJournalSide(d2, c2))
            ),
            hint: "Enter opening balances. Each selected account needs a positive debit or credit.",
          },
          {
            title: "Review opening balances",
            description:
              "Check the stock and balances. They must balance before posting.",
          },
        ]}
      >
        <StepPanel step={0}>
          <PeriodField id="ob-period" value={periodId} onChange={setPeriodId} />
          <PostingDateFields
            date={transactionDate}
            idPrefix="opening"
            pending={pending || uncertain}
          />
          <FieldGroup density="compact" layout="responsive-two-column">
            <Field>
              <FieldLabel htmlFor="ob-device">Opening device</FieldLabel>
              <AppSelect
                id="ob-device"
                value={deviceVariant}
                onChange={(value) => {
                  setDeviceVariant(value)
                  const preset = variants.data?.find(
                    (variant) => variant.id === value
                  )?.condition_default
                  if (preset && isDeviceCondition(preset))
                    setDeviceCondition(preset)
                }}
                placeholder="Device"
                options={(variants.data ?? [])
                  .filter((row) => row.tracking_mode === "serialized")
                  .map((row) => ({ value: row.id, label: row.sku }))}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="ob-condition">Device condition</FieldLabel>
              <AppSelect
                id="ob-condition"
                value={deviceCondition}
                onChange={(value) => {
                  if (isDeviceCondition(value)) setDeviceCondition(value)
                }}
                placeholder="Condition"
                options={DEVICE_CONDITIONS}
              />
            </Field>
            {identifierKind === "serial" ? (
              <>
                <Field>
                  <FieldLabel htmlFor="ob-serial">Serial number</FieldLabel>
                  <Input
                    id="ob-serial"
                    value={identifier}
                    onChange={(event) => setIdentifier(event.target.value)}
                    autoComplete="off"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="ob-maker">Manufacturer</FieldLabel>
                  <Input
                    id="ob-maker"
                    value={serialMaker}
                    onChange={(event) => setSerialMaker(event.target.value)}
                    autoComplete="off"
                  />
                </Field>
              </>
            ) : (
              <>
                <Field>
                  <FieldLabel htmlFor="ob-imei">IMEI 1</FieldLabel>
                  <Input
                    id="ob-imei"
                    value={identifier}
                    onChange={(event) => setIdentifier(event.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="ob-imei2">IMEI 2</FieldLabel>
                  <Input
                    id="ob-imei2"
                    value={imei2}
                    onChange={(event) => setImei2(event.target.value)}
                  />
                </Field>
              </>
            )}
            <Field>
              <FieldLabel htmlFor="ob-dcost">Device cost</FieldLabel>
              <Input
                id="ob-dcost"
                value={deviceCost}
                onChange={(event) => setDeviceCost(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="ob-acc">Opening accessory</FieldLabel>
              <AppSelect
                id="ob-acc"
                value={accVariant}
                onChange={(value) => {
                  setAccVariant(value)
                  setAccPackId("")
                }}
                placeholder="Accessory"
                options={(variants.data ?? [])
                  .filter((row) => row.tracking_mode === "quantity")
                  .map((row) => ({
                    value: row.id,
                    label: `${row.sku}${row.base_unit_symbol ? ` · per ${row.base_unit_symbol}` : ""}`,
                  }))}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="ob-aunit">Unit</FieldLabel>
              <AppSelect
                id="ob-aunit"
                value={accPackId}
                onChange={setAccPackId}
                placeholder={
                  selectedAccessoryUnit
                    ? `Unit (${selectedAccessoryUnit})`
                    : "Unit"
                }
                disabled={!accVariant}
                options={[
                  {
                    value: "",
                    label: selectedAccessoryUnit
                      ? `Unit (${selectedAccessoryUnit})`
                      : "Unit",
                  },
                  ...selectedAccessoryPacks.map((pack) => ({
                    value: pack.id,
                    label: `${pack.name} (${pack.symbol}) · ${pack.stock_numerator}/${pack.stock_denominator} ${selectedAccessoryUnit ?? "stock"}`,
                  })),
                ]}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="ob-aqty">
                Accessory quantity
                {selectedAccessoryPack
                  ? ` (${selectedAccessoryPack.symbol})`
                  : selectedAccessoryUnit
                    ? ` (${selectedAccessoryUnit})`
                    : ""}
              </FieldLabel>
              <Input
                id="ob-aqty"
                value={accQty}
                onChange={(event) => setAccQty(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="ob-acost">
                Accessory unit cost
                {selectedAccessoryPack
                  ? ` per ${selectedAccessoryPack.symbol}`
                  : ""}
              </FieldLabel>
              <Input
                id="ob-acost"
                value={accCost}
                onChange={(event) => setAccCost(event.target.value)}
                autoComplete="off"
              />
            </Field>
          </FieldGroup>
        </StepPanel>
        <StepPanel step={1}>
          <FieldGroup
            density="compact"
            className="grid sm:grid-cols-2 xl:grid-cols-4"
          >
            <AccountField
              id="ob-a1"
              label="Account 1"
              value={a1}
              onChange={setA1}
            />
            <Field>
              <FieldLabel htmlFor="ob-d1">Debit 1</FieldLabel>
              <Input
                id="ob-d1"
                value={d1}
                onChange={(event) => setD1(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="ob-c1">Credit 1</FieldLabel>
              <Input
                id="ob-c1"
                value={c1}
                onChange={(event) => setC1(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="ob-p1">Customer or supplier 1</FieldLabel>
              <AppSelect
                id="ob-p1"
                value={p1}
                onChange={setP1}
                placeholder="Party"
                options={(parties.data ?? []).map((party) => ({
                  value: party.id,
                  label: party.display_name,
                }))}
              />
            </Field>
            <AccountField
              id="ob-a2"
              label="Account 2"
              value={a2}
              onChange={setA2}
            />
            <Field>
              <FieldLabel htmlFor="ob-d2">Debit 2</FieldLabel>
              <Input
                id="ob-d2"
                value={d2}
                onChange={(event) => setD2(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="ob-c2">Credit 2</FieldLabel>
              <Input
                id="ob-c2"
                value={c2}
                onChange={(event) => setC2(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="ob-p2">Customer or supplier 2</FieldLabel>
              <AppSelect
                id="ob-p2"
                value={p2}
                onChange={setP2}
                placeholder="Party"
                options={(parties.data ?? []).map((party) => ({
                  value: party.id,
                  label: party.display_name,
                }))}
              />
            </Field>
          </FieldGroup>
        </StepPanel>
        <StepPanel step={2}>
          {postError ? (
            <p role="alert" className="text-sm text-destructive">
              {postError}
            </p>
          ) : null}
          {uncertain ? (
            <p role="status" className="text-sm text-muted-foreground">
              {UNCERTAIN_OUTCOME_MESSAGE}
            </p>
          ) : null}
          <PostingDateNotice date={transactionDate} />
          <PostingReview
            items={[
              { label: "Date", value: transactionDate.reviewDate },
              {
                label: "Saved at",
                value: "Set when you save",
              },
              { label: "Stock", value: stockSummary },
              {
                label: "Entries",
                value:
                  glCount === 0
                    ? "No entries"
                    : `${glCount} line${glCount === 1 ? "" : "s"}`,
              },
              {
                label: "After posting",
                value: "Opening stock and account balances will be recorded.",
              },
            ]}
            warning={
              !periodId ? (
                <p className="text-sm text-muted-foreground">
                  Choose an open accounting period before posting.
                </p>
              ) : undefined
            }
          />
        </StepPanel>
      </StepFlow>
    </section>
  )
}

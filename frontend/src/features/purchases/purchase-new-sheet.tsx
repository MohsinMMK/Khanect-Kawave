import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { Add01Icon, ShoppingBag01Icon } from "@hugeicons/core-free-icons"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { toast } from "@/lib/toast"

import { AppSelect } from "@/components/app-select"
import {
  blockRetainedPosting,
  useRetainedPostingGuard,
} from "@/components/command-palette/retained-posting-guard"
import {
  DeviceIdentifierInput,
  DeviceIdentifierValue,
} from "@/components/device-identifier-input"
import { errorMessage } from "@/components/form-utils"
import { MoneyText } from "@/components/money-text"
import { PostingDateRows } from "@/components/posting-date-row"
import { ErrorAlert } from "@/components/query-state"
import { RecordAddFooter, RecordAddSheet } from "@/components/record-add-sheet"
import {
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { SettlementFields } from "@/components/settlement-fields"
import { Button } from "@/components/ui/button"
import { FieldDescription, FieldError, FieldGroup } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RecordPanel } from "@/components/ui/record-panel"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { SectionTitle } from "@/components/workspace-heading"
import { AddItemSheet } from "@/features/catalog/add-item-flow"
import { ReceivedLabels } from "@/features/catalog/received-labels"
import { PartyCreateSheet } from "@/features/parties/party-create-sheet"
import {
  fetchParties,
  fetchPeriods,
  fetchVariantUnitProfiles,
  fetchVariants,
  postPurchase,
  validateCatalogConversion,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { isDefiniteRejection } from "@/lib/http"
import { useIdempotencyKey } from "@/lib/idempotency"
import type { LabelCode } from "@/lib/label-codes"
import {
  addMoney,
  moneyEqual,
  multiplyMoneyByQuantity,
  parseStaffMoney,
} from "@/lib/money"
import { can } from "@/lib/permissions"
import { UNCERTAIN_OUTCOME_MESSAGE } from "@/lib/plain-messages"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import { useShop } from "@/lib/business-type"
import {
  buildSettlements,
  EMPTY_SETTLEMENT,
  settlementEntered,
  hasValidSettlements,
  settlementsDraftTotal,
  type SettlementDraft,
} from "@/lib/settlement"
import type {
  AccessoryIntake,
  DeviceIntake,
  IdentifierInput,
  Variant,
} from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { useDefaultPeriod } from "@/lib/use-default-period"
import { useTransactionDate } from "@/lib/use-transaction-date"

import { readBoxLabel } from "@/lib/box-label"
import { buildPurchaseRequest } from "./purchase-request"
import { useVariantTitle, variantOptionLabel } from "./use-variant-title"
import { keepEnterFromPosting } from "@/lib/keep-enter-from-posting"
import { OnboardingTip } from "@/components/onboarding/onboarding-tip"

/** The purchase just saved, as the sheet and its host refer to it. */
type SavedPurchase = { id: string; docNumber: string }

/**
 * Where a new purchase starts: the supplier it is bought from and the item
 * chosen for its first line (a supplier's New purchase, an item's Receive).
 * Each new object seeds the draft once.
 */
export type PurchasePreset = { partyId?: string; variantId?: string }

/** The values a preset filled in; they are not edits. */
type PresetSeed = { partyId: string; variantId: string; accVariant: string }
const NO_PRESET_SEED: PresetSeed = {
  partyId: "",
  variantId: "",
  accVariant: "",
}

/**
 * A new purchase as one record sheet: who it was bought from, the date (and
 * the accounting period only when it cannot follow the date), the devices
 * and accessories received with their IMEI or serial numbers, and how it was
 * paid, with an optional internal note. Field problems show after the first
 * Save. Closing a changed draft asks before discarding it; a save that is
 * pending or whose outcome is unknown keeps the sheet open,
 * and its retry resends the exact same request. Hosts mount it on first
 * open and keep it mounted, so Purchases and Devices both record purchases
 * in place.
 */
export function NewPurchaseSheet({
  open,
  onOpenChange,
  onSaved,
  onViewPurchase,
  preset,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Seeds the supplier and the first line's item; a new object seeds again. */
  preset?: PurchasePreset
  /** Runs once the purchase is saved, after the shared refresh started. */
  onSaved?: (purchase: SavedPurchase) => void
  /** Opens the saved purchase in the host; defaults to its document page. */
  onViewPurchase?: (id: string) => void
}) {
  const { user } = useAuth()
  // Quick-add of a supplier or catalog item follows those permissions.
  const canAddParty = can(user, "party_write")
  const canAddItem = can(user, "catalog_write")
  const queryClient = useQueryClient()
  const [postedPurchase, setPostedPurchase] = useState<SavedPurchase | null>(
    null
  )
  useEffect(() => {
    if (!postedPurchase) return
    const timer = window.setTimeout(() => {
      document.getElementById("purchase-posted-title")?.focus()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [postedPurchase])
  const periods = useQuery({ queryKey: keys.periods, queryFn: fetchPeriods })
  const parties = useQuery({ queryKey: keys.parties, queryFn: fetchParties })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
  })
  const unitProfiles = useQuery({
    queryKey: keys.catalogUnitProfiles,
    queryFn: fetchVariantUnitProfiles,
  })
  const itemTitle = useVariantTitle()
  const [submitted, setSubmitted] = useState(false)
  const [periodId, setPeriodId] = useState("")
  const [partyId, setPartyId] = useState("")
  const [source, setSource] = useState("supplier")
  const [quickPartyOpen, setQuickPartyOpen] = useState(false)
  const [itemKind, setItemKind] = useState<"device" | "accessory">("device")
  // With IMEI and serial number tracking off the bill takes items only.
  const devicesOn = useShop().features.device_identity
  const shownItemKind = devicesOn ? itemKind : "accessory"
  const [newItemOpen, setNewItemOpen] = useState(false)
  const [newItemKey, setNewItemKey] = useState(0)
  const [variantId, setVariantId] = useState("")
  const [selectedDeviceChoice, setSelectedDeviceChoice] = useState<{
    value: string
    label: string
  } | null>(null)
  const [condition, setCondition] = useState("new")
  const [unitCost, setUnitCost] = useState("")
  const [imei1, setImei1] = useState("")
  const [imei2, setImei2] = useState("")
  const [serial, setSerial] = useState("")
  const [serialScope, setSerialScope] = useState("")
  const [intakeError, setIntakeError] = useState<string | null>(null)
  const [devices, setDevices] = useState<DeviceIntake[]>([])
  const [accVariant, setAccVariant] = useState("")
  const [accPackId, setAccPackId] = useState("")
  const [accQty, setAccQty] = useState("1")
  const [accCost, setAccCost] = useState("")
  const [accLot, setAccLot] = useState("")
  const [accExpiry, setAccExpiry] = useState("")
  const [accessories, setAccessories] = useState<AccessoryIntake[]>([])
  const [settlement, setSettlement] =
    useState<SettlementDraft>(EMPTY_SETTLEMENT)
  const [memo, setMemo] = useState("")
  const [presetSeed, setPresetSeed] = useState<PresetSeed>(NO_PRESET_SEED)
  const purchaseKey = useIdempotencyKey("po")
  const transactionDate = useTransactionDate(periodId, {
    workflow: "purchase",
    variantIds: [
      ...devices.map((line) => line.variant_id),
      ...accessories.map((line) => line.variant_id),
    ],
    unsupportedReason:
      source !== "supplier"
        ? "Buying from customers and trade-ins can only use today’s date."
        : buildSettlements(settlement, true).some(
              (entry) =>
                entry.method === "cash" || entry.method === "card_terminal"
            )
          ? "Past-dated purchases must be paid by bank transfer or put on account."
          : accessories.some(
                (line) => line.supplier_lot_code || line.expiry_date
              )
            ? "Batch or expiry stock can only use today’s date."
            : null,
  })

  const serialized = useMemo(
    () =>
      (variants.data ?? []).filter(
        (variant) => variant.tracking_mode === "serialized" && variant.is_active
      ),
    [variants.data]
  )
  const quantity = useMemo(
    () =>
      (variants.data ?? []).filter(
        (variant) => variant.tracking_mode === "quantity" && variant.is_active
      ),
    [variants.data]
  )
  const deviceVariantUnavailable = Boolean(
    variantId && !serialized.some((variant) => variant.id === variantId)
  )
  const deviceChoices = serialized.map((variant) => ({
    value: variant.id,
    label: variantOptionLabel(itemTitle(variant), variant),
  }))
  if (deviceVariantUnavailable && selectedDeviceChoice) {
    deviceChoices.push({
      ...selectedDeviceChoice,
      label: `${selectedDeviceChoice.label} (unavailable)`,
    })
  }
  const lineTitle = (
    choices: readonly Variant[],
    lineVariantId: string,
    fallback: string
  ) => {
    const variant = choices.find((choice) => choice.id === lineVariantId)
    return variant ? itemTitle(variant) : fallback
  }
  const selectedAccProfile = (unitProfiles.data ?? []).find(
    (profile) => profile.variant_id === accVariant
  )
  const selectedAccPacks = (selectedAccProfile?.packs ?? []).filter(
    (pack) => pack.is_active
  )
  const selectedAccPack = selectedAccPacks.find((pack) => pack.id === accPackId)
  const selectedAccUnit =
    quantity.find((variant) => variant.id === accVariant)?.base_unit_symbol ??
    selectedAccProfile?.base_unit_symbol

  const attemptedCommand = useRef<ReturnType<
    typeof buildPurchaseRequest
  > | null>(null)
  const outcomeUnknown = useRef(false)
  const [uncertain, setUncertain] = useState(false)
  useRetainedPostingGuard(() => attemptedCommand.current !== null)
  const mutation = useMutation({
    mutationFn: async (command: ReturnType<typeof buildPurchaseRequest>) => {
      const document = await postPurchase(command)
      if (!document?.id || !document.doc_number)
        throw new Error(UNCERTAIN_OUTCOME_MESSAGE)
      return document
    },
    onError: (error) => {
      const keepCommand = outcomeUnknown.current || !isDefiniteRejection(error)
      outcomeUnknown.current = keepCommand
      setUncertain(keepCommand)
      if (!keepCommand) {
        attemptedCommand.current = null
        purchaseKey.rotate()
      }
      void transactionDate.refresh()
    },
    onSuccess: (document) => {
      attemptedCommand.current = null
      outcomeUnknown.current = false
      setUncertain(false)
      const saved = { id: document.id, docNumber: document.doc_number }
      setPostedPurchase(saved)
      transactionDate.reset()
      void transactionDate.refresh()
      purchaseKey.rotate()
      toast.success("Purchase saved.")
      // Stock, balances, payables and reports changed, not only the registers.
      // Not awaited, so the form unlocks while the screens refresh.
      void refreshAfterPosting(queryClient).then((refreshed) => {
        if (!refreshed)
          toast.warning(
            "Purchase saved. Reload the page to see the latest details."
          )
      })
      onSaved?.(saved)
    },
  })

  const postingLocked = mutation.isPending || uncertain
  const {
    markTouched: markPeriodTouched,
    reset: resetPeriod,
    isDefault: periodIsDefault,
  } = useDefaultPeriod({
    periods: periods.data,
    effectiveDate: transactionDate.state.effectiveDate,
    value: periodId,
    onChange: setPeriodId,
    locked: postingLocked,
  })
  // Defaults (supplier, new condition, one accessory, the automatic period)
  // and what a preset chose are not edits. A saved purchase, or a save that
  // is pending or unconfirmed, is held by the close guard instead.
  const dirty =
    !postedPurchase &&
    !postingLocked &&
    Boolean(
      partyId !== presetSeed.partyId ||
      source !== "supplier" ||
      devices.length ||
      accessories.length ||
      settlementEntered(settlement) ||
      memo.trim() ||
      transactionDate.dirty ||
      (periodId && !periodIsDefault) ||
      [unitCost, imei1, imei2, serial, serialScope, accCost, accLot, accExpiry]
        .join("")
        .trim() ||
      variantId !== presetSeed.variantId ||
      accVariant !== presetSeed.accVariant ||
      condition !== "new" ||
      accQty !== "1"
    )

  const draftTotal = useMemo(() => {
    try {
      const deviceAmounts = devices.map((device) => {
        const canonical =
          parseStaffMoney(device.unit_cost.trim()) ?? device.unit_cost.trim()
        if (!parseStaffMoney(canonical)) {
          throw new Error("invalid")
        }
        return canonical
      })
      const accessoryAmounts = accessories.map((line) => {
        const unit =
          parseStaffMoney(line.unit_cost.trim()) ?? line.unit_cost.trim()
        return multiplyMoneyByQuantity(unit, line.quantity.trim())
      })
      return [...deviceAmounts, ...accessoryAmounts].reduce(
        (sum, amount) => addMoney(sum, amount),
        "0.00"
      )
    } catch {
      return null
    }
  }, [devices, accessories])

  const tenderTotal = settlementsDraftTotal(settlement, true)
  const selectedParty = (parties.data ?? []).find(
    (party) => party.id === partyId
  )
  const onAccountWithoutSupplier = Boolean(
    source === "individual" &&
    settlement.on_account.trim() &&
    !selectedParty?.is_supplier
  )
  const paymentMatches = Boolean(
    draftTotal &&
    tenderTotal &&
    hasValidSettlements(settlement, true) &&
    moneyEqual(draftTotal, tenderTotal)
  )
  const canPost = Boolean(
    transactionDate.canPost &&
    periodId &&
    partyId &&
    selectedParty?.is_active &&
    (devices.length > 0 || accessories.length > 0) &&
    paymentMatches &&
    (source !== "supplier" || selectedParty?.is_supplier) &&
    !onAccountWithoutSupplier
  )
  const lineSummary =
    devices.length === 0 && accessories.length === 0
      ? "No items yet"
      : [
          devices.length
            ? `${devices.length} device${devices.length === 1 ? "" : "s"}`
            : null,
          accessories.length
            ? `${accessories.length} accessor${accessories.length === 1 ? "y line" : "y lines"}`
            : null,
        ]
          .filter(Boolean)
          .join(" · ")

  // Shown after the first Save, in the same terms `canPost` checks.
  const problems = submitted
    ? {
        party:
          selectedParty?.is_active &&
          (source !== "supplier" || selectedParty.is_supplier)
            ? undefined
            : source === "supplier"
              ? "Choose an active supplier."
              : "Choose the customer selling to you.",
        period: periodId ? undefined : "Choose an open accounting period.",
        items:
          devices.length === 0 && accessories.length === 0
            ? "Add at least one device or accessory."
            : draftTotal
              ? undefined
              : "Check the item costs.",
        payment: onAccountWithoutSupplier
          ? "Only a customer who is also a supplier can be put on account."
          : paymentMatches
            ? undefined
            : "The payments must add up to the purchase total.",
      }
    : {
        party: undefined,
        period: undefined,
        items: undefined,
        payment: undefined,
      }

  // One label per device, and one per counted accessory in its stock unit.
  const receivedLabels = (() => {
    const counts = new Map<string, number>()
    for (const device of devices) {
      counts.set(device.variant_id, (counts.get(device.variant_id) ?? 0) + 1)
    }
    for (const line of accessories) {
      const pack = line.pack_version_id
        ? unitProfiles.data
            ?.find((profile) => profile.variant_id === line.variant_id)
            ?.packs.find((entry) => entry.id === line.pack_version_id)
        : undefined
      const stockQuantity = pack
        ? (Number(line.quantity) * Number(pack.stock_numerator)) /
          Number(pack.stock_denominator)
        : Number(line.quantity)
      counts.set(
        line.variant_id,
        (counts.get(line.variant_id) ?? 0) + Math.ceil(stockQuantity)
      )
    }
    return Array.from(counts, ([id, count]) => ({
      variant: (variants.data ?? []).find((variant) => variant.id === id),
      count,
    })).filter(
      (entry): entry is { variant: Variant; count: number } =>
        entry.variant !== undefined
    )
  })()

  function openNewItem() {
    setNewItemKey((value) => value + 1)
    setNewItemOpen(true)
  }

  function chooseNewItem(variant: Variant) {
    if (variant.tracking_mode === "serialized") {
      setItemKind("device")
      setVariantId(variant.id)
      setSelectedDeviceChoice({
        value: variant.id,
        label: variantOptionLabel(itemTitle(variant), variant),
      })
      setIntakeError(null)
    } else {
      setItemKind("accessory")
      setAccVariant(variant.id)
      setAccPackId("")
    }
  }

  // Discard, Receive another and closing after a save all start the next
  // purchase from the same empty draft, so an untouched sheet never asks.
  function resetDraft() {
    setSubmitted(false)
    setPostedPurchase(null)
    setDevices([])
    setAccessories([])
    setSettlement(EMPTY_SETTLEMENT)
    setIntakeError(null)
    setUnitCost("")
    setImei1("")
    setImei2("")
    setSerial("")
    setSerialScope("")
    setAccQty("1")
    setAccCost("")
    setAccLot("")
    setAccExpiry("")
    setMemo("")
    setPartyId("")
    setSource("supplier")
    setPeriodId("")
    resetPeriod()
    transactionDate.reset()
    setItemKind("device")
    setVariantId("")
    setSelectedDeviceChoice(null)
    setCondition("new")
    setAccVariant("")
    setAccPackId("")
    setPresetSeed(NO_PRESET_SEED)
    mutation.reset()
  }

  // A preset fills the supplier and chooses its item for the first line
  // once the items are loaded (an item that is no longer active is left
  // out). A saved purchase still on screen gives way to the new draft.
  const appliedPreset = useRef<PurchasePreset | null>(null)
  const presetItemsReady = Boolean(variants.data || variants.error)
  useEffect(() => {
    if (!preset || appliedPreset.current === preset) return
    if (postingLocked) return
    if (preset.variantId && !presetItemsReady) return
    let active = true
    queueMicrotask(() => {
      if (!active || appliedPreset.current === preset) return
      appliedPreset.current = preset
      if (postedPurchase) resetDraft()
      const seed: PresetSeed = { ...NO_PRESET_SEED }
      if (preset.partyId) {
        setSource("supplier")
        setPartyId(preset.partyId)
        seed.partyId = preset.partyId
      }
      const variant = preset.variantId
        ? (variants.data ?? []).find(
            (item) => item.id === preset.variantId && item.is_active
          )
        : undefined
      if (variant?.tracking_mode === "serialized") {
        chooseNewItem(variant)
        seed.variantId = variant.id
      } else if (variant?.tracking_mode === "quantity") {
        chooseNewItem(variant)
        seed.accVariant = variant.id
      }
      setPresetSeed(seed)
    })
    return () => {
      active = false
    }
  })

  function submitPurchase(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    // A quick-add sheet's own form submits through this one in React.
    if (event.target !== event.currentTarget) return
    if (mutation.isPending) return
    if (attemptedCommand.current) {
      mutation.mutate(attemptedCommand.current)
      return
    }
    setSubmitted(true)
    if (!canPost) return
    const command = buildPurchaseRequest({
      dateInput: transactionDate.prepare() as Record<string, unknown>,
      idempotencyKey: purchaseKey.key,
      periodId,
      partyId,
      source,
      devices,
      accessories,
      settlement,
      memo,
    })
    attemptedCommand.current = command
    mutation.mutate(command)
  }

  /** A box label fills IMEI 1, IMEI 2 and the serial it carries at once. */
  function fillFromLabel(codes: LabelCode[]) {
    const read = readBoxLabel(codes, "both")
    if (read?.imeis) {
      setImei1(read.imeis.first)
      setImei2(read.imeis.second)
    }
    if (read?.serial) setSerial(read.serial)
  }

  function addDevice() {
    setIntakeError(null)
    const variant = serialized.find((item) => item.id === variantId)
    if (!variant || !parseStaffMoney(unitCost)) {
      setIntakeError("Choose a device and enter a cost above zero")
      return
    }
    if (
      (variant.required_identifier_kind === "imei" && !imei1.trim()) ||
      (variant.required_identifier_kind === "serial" && !serial.trim())
    ) {
      setIntakeError(
        `${variant.required_identifier_kind === "serial" ? "Serial" : "IMEI"} needed for this device`
      )
      return
    }
    const identifiers: IdentifierInput[] = []
    if (imei1.trim()) {
      identifiers.push({ identifier_type: "imei", value: imei1.trim() })
    }
    if (imei2.trim()) {
      identifiers.push({ identifier_type: "imei", value: imei2.trim() })
    }
    if (serial.trim()) {
      identifiers.push({
        identifier_type: "serial",
        value: serial.trim(),
        manufacturer_scope: serialScope.trim() || null,
      })
    }
    const imeis = identifiers.filter(
      (identifier) => identifier.identifier_type === "imei"
    )
    if (imeis.some((identifier) => !/^\d{8,16}$/.test(identifier.value))) {
      setIntakeError(
        "IMEI must contain 8 to 16 digits. Check the scanned or pasted number."
      )
      return
    }
    const draftImeis = devices.flatMap((device) =>
      device.identifiers
        .filter((identifier) => identifier.identifier_type === "imei")
        .map((identifier) => identifier.value)
    )
    if (
      new Set(imeis.map((identifier) => identifier.value)).size !==
        imeis.length ||
      imeis.some((identifier) => draftImeis.includes(identifier.value))
    ) {
      setIntakeError(
        "This IMEI is already in this purchase. Each physical device needs its own IMEI or serial number."
      )
      return
    }
    setDevices((current) => [
      ...current,
      {
        variant_id: variantId,
        condition,
        unit_cost: parseStaffMoney(unitCost) ?? unitCost.trim(),
        identifiers,
      },
    ])
    setImei1("")
    setImei2("")
    setSerial("")
  }

  async function addAccessory() {
    const validQuantity =
      /^\d+(?:\.\d{1,4})?$/.test(accQty.trim()) && Number(accQty) > 0
    if (
      !quantity.some((variant) => variant.id === accVariant) ||
      !validQuantity ||
      !parseStaffMoney(accCost)
    ) {
      toast.error(
        "Choose an accessory, enter a quantity above zero (up to 4 decimals) and a cost"
      )
      return
    }
    // The server takes each item once per purchase, whatever its unit or lot.
    if (accessories.some((line) => line.variant_id === accVariant)) {
      toast.error(
        `${lineTitle(quantity, accVariant, "This accessory")} is already on this purchase. Remove its line to change it.`
      )
      return
    }
    if (accPackId) {
      try {
        const preview = await validateCatalogConversion({
          pack_version_id: accPackId,
          quantity: accQty.trim(),
        })
        toast.message(
          `${accQty.trim()} ${selectedAccPack?.symbol ?? "pack"} = ${preview.stock_quantity} ${selectedAccUnit ?? "stock"}`
        )
      } catch (cause) {
        toast.error(errorMessage(cause))
        return
      }
    }
    const line = {
      variant_id: accVariant,
      quantity: accQty.trim(),
      unit_cost: parseStaffMoney(accCost)!,
      ...(accPackId ? { pack_version_id: accPackId } : {}),
      ...(accLot.trim() ? { supplier_lot_code: accLot.trim() } : {}),
      ...(accExpiry.trim() ? { expiry_date: accExpiry.trim() } : {}),
    }
    // A second press while the pack was checked adds nothing more.
    setAccessories((current) =>
      current.some((added) => added.variant_id === line.variant_id)
        ? current
        : [...current, line]
    )
    setAccQty("1")
    setAccCost("")
  }

  const newItemButton = canAddItem ? (
    <Button type="button" variant="outline" onClick={openNewItem}>
      <HugeiconsIcon icon={Add01Icon} data-icon="inline-start" aria-hidden />
      New item
    </Button>
  ) : null
  const intakeDescribedBy = intakeError ? "po-intake-error" : undefined

  const quickAddSheets = (
    <>
      <PartyCreateSheet
        open={quickPartyOpen}
        onOpenChange={setQuickPartyOpen}
        origin="purchase"
        kind={source === "supplier" ? "supplier" : "customer"}
        existingParties={parties.data ?? []}
        onSelected={setPartyId}
      />
      {/* Mounted on first use; each New item starts a fresh sheet. */}
      {newItemKey > 0 ? (
        <AddItemSheet
          key={newItemKey}
          purpose="purchase"
          canSetCost={user?.role === "owner"}
          open={newItemOpen}
          onOpenChange={setNewItemOpen}
          initialKind={shownItemKind}
          onSaved={({ variant }) => chooseNewItem(variant)}
        />
      ) : null}
    </>
  )

  const savedBody = postedPurchase ? (
    <section
      aria-labelledby="purchase-posted-title"
      className="flex min-w-0 flex-col gap-6"
    >
      <header className="flex flex-col gap-1">
        <SectionTitle
          level={2}
          id="purchase-posted-title"
          tabIndex={-1}
          className="outline-none"
        >
          Purchase {postedPurchase.docNumber} saved
        </SectionTitle>
      </header>
      <ReceivedLabels entries={receivedLabels} />
    </section>
  ) : null

  const formBody = (
    <fieldset
      disabled={postingLocked}
      className="m-0 min-w-0 border-0 p-0"
      onKeyDown={keepEnterFromPosting}
    >
      <RecordSections>
        <OnboardingTip
          mark="tip.purchase"
          text="onboarding.tip.purchase.text"
          title="onboarding.tip.purchase.title"
        />
        <RecordFieldSection title="Purchase">
          <RecordFieldRow label="Bought from" htmlFor="po-source">
            <ToggleGroup
              id="po-source"
              variant="outline"
              aria-label="Bought from"
              value={[source]}
              onValueChange={(next) => {
                if (next.length > 0) {
                  setSource(next[0])
                  setPartyId("")
                }
              }}
            >
              <ToggleGroupItem value="supplier">Supplier</ToggleGroupItem>
              <ToggleGroupItem value="individual">
                Buy from customer
              </ToggleGroupItem>
            </ToggleGroup>
          </RecordFieldRow>
          {parties.error ? (
            <ErrorAlert
              error={parties.error}
              title="Suppliers and customers unavailable"
              recovery="They could not be loaded. Try again before saving."
              onRetry={() => void parties.refetch()}
              isRetrying={parties.isFetching}
            />
          ) : (
            <RecordFieldRow
              label={source === "supplier" ? "Supplier" : "Customer"}
              htmlFor="po-party"
              invalid={Boolean(problems.party)}
            >
              <div className="flex min-w-0 items-center gap-2">
                <div className="min-w-0 flex-1">
                  <AppSelect
                    id="po-party"
                    value={partyId}
                    onChange={setPartyId}
                    placeholder={
                      source === "supplier"
                        ? "Select supplier"
                        : "Select customer"
                    }
                    aria-invalid={problems.party ? true : undefined}
                    aria-describedby={
                      problems.party ? "po-party-error" : undefined
                    }
                    options={(parties.data ?? [])
                      .filter(
                        (party) =>
                          party.is_active &&
                          (source === "supplier"
                            ? party.is_supplier
                            : party.is_customer || party.is_supplier)
                      )
                      .map((party) => ({
                        value: party.id,
                        label: party.display_name,
                      }))}
                  />
                </div>
                {canAddParty ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setQuickPartyOpen(true)}
                  >
                    Add {source === "supplier" ? "supplier" : "seller"}
                  </Button>
                ) : null}
              </div>
              {problems.party ? (
                <FieldError id="po-party-error">{problems.party}</FieldError>
              ) : null}
            </RecordFieldRow>
          )}
          <PostingDateRows
            date={transactionDate}
            idPrefix="purchase"
            pending={postingLocked}
            showErrors={submitted}
            period={{
              value: periodId,
              onChange: (value) => {
                markPeriodTouched()
                setPeriodId(value)
              },
              periods: periods.data,
              automatic: periodIsDefault,
              error: problems.period ?? null,
            }}
          />
        </RecordFieldSection>

        <RecordFieldSection title="Items">
          {variants.error ? (
            <ErrorAlert
              error={variants.error}
              title="Items unavailable"
              recovery="Items could not be loaded. Try again before adding them."
              onRetry={() => void variants.refetch()}
              isRetrying={variants.isFetching}
            />
          ) : null}
          <Tabs
            value={shownItemKind}
            onValueChange={(value) => {
              if (value === "device" || value === "accessory") {
                setItemKind(value)
              }
            }}
            className="min-w-0"
          >
            {devicesOn ? (
              <TabsList aria-label="Item type" className="self-start">
                <TabsTrigger value="device">Device</TabsTrigger>
                <TabsTrigger value="accessory">Accessory</TabsTrigger>
              </TabsList>
            ) : null}
            <TabsContent value="device">
              <FieldGroup layout="rows" className="mt-2 min-w-0">
                <RecordFieldRow
                  label="Device"
                  htmlFor="po-variant"
                  invalid={deviceVariantUnavailable}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <AppSelect
                        id="po-variant"
                        value={variantId}
                        onChange={(value) => {
                          // Base UI may clear a value when refreshed options disappear.
                          if (!value) return
                          setVariantId(value)
                          const choice = deviceChoices.find(
                            (option) => option.value === value
                          )
                          if (choice && value !== selectedDeviceChoice?.value) {
                            setSelectedDeviceChoice(choice)
                          }
                        }}
                        placeholder="Device"
                        options={deviceChoices}
                        aria-invalid={deviceVariantUnavailable}
                        aria-describedby={
                          deviceVariantUnavailable
                            ? "po-variant-unavailable"
                            : undefined
                        }
                      />
                    </div>
                    {newItemButton}
                  </div>
                  {deviceVariantUnavailable ? (
                    <FieldDescription id="po-variant-unavailable">
                      This device is no longer available. Choose another device,
                      or add it as a new item.
                    </FieldDescription>
                  ) : null}
                </RecordFieldRow>
                <RecordFieldRow label="Condition" htmlFor="po-condition">
                  <ToggleGroup
                    id="po-condition"
                    variant="outline"
                    aria-label="Condition"
                    value={[condition]}
                    onValueChange={(next) => {
                      if (next.length > 0) {
                        setCondition(next[0])
                      }
                    }}
                  >
                    <ToggleGroupItem value="new">New</ToggleGroupItem>
                    <ToggleGroupItem value="used">Used</ToggleGroupItem>
                    <ToggleGroupItem value="refurbished">
                      Refurbished
                    </ToggleGroupItem>
                  </ToggleGroup>
                </RecordFieldRow>
                <RecordFieldRow label="Unit cost" htmlFor="po-cost">
                  <Input
                    id="po-cost"
                    inputMode="decimal"
                    placeholder="0.00"
                    aria-invalid={Boolean(intakeError)}
                    aria-describedby={intakeDescribedBy}
                    value={unitCost}
                    onChange={(event) => setUnitCost(event.target.value)}
                    autoComplete="off"
                  />
                </RecordFieldRow>
                <RecordFieldRow label="IMEI 1" htmlFor="po-imei1">
                  <DeviceIdentifierInput
                    id="po-imei1"
                    label="IMEI 1"
                    kind="imei"
                    invalid={Boolean(intakeError)}
                    describedBy={intakeDescribedBy}
                    value={imei1}
                    onChange={setImei1}
                    onLabel={fillFromLabel}
                  />
                </RecordFieldRow>
                <RecordFieldRow label="IMEI 2" htmlFor="po-imei2">
                  <DeviceIdentifierInput
                    id="po-imei2"
                    label="IMEI 2"
                    kind="imei"
                    value={imei2}
                    onChange={setImei2}
                  />
                </RecordFieldRow>
                <RecordFieldRow label="Serial" htmlFor="po-serial">
                  <DeviceIdentifierInput
                    id="po-serial"
                    label="Serial"
                    kind="serial"
                    value={serial}
                    onChange={setSerial}
                  />
                </RecordFieldRow>
                <RecordFieldRow label="Serial brand" htmlFor="po-scope">
                  <Input
                    id="po-scope"
                    value={serialScope}
                    onChange={(event) => setSerialScope(event.target.value)}
                    autoComplete="off"
                    placeholder="Brand the serial number belongs to"
                  />
                </RecordFieldRow>
                <div className="flex flex-col gap-2 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="self-start"
                    onClick={addDevice}
                  >
                    Add device
                  </Button>
                  {intakeError ? (
                    <p
                      id="po-intake-error"
                      role="alert"
                      className="text-sm text-destructive"
                    >
                      {intakeError}
                    </p>
                  ) : null}
                </div>
              </FieldGroup>
            </TabsContent>
            <TabsContent value="accessory">
              <FieldGroup layout="rows" className="mt-2 min-w-0">
                <RecordFieldRow label="Accessory" htmlFor="po-acc">
                  <div className="flex min-w-0 items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <AppSelect
                        id="po-acc"
                        value={accVariant}
                        onChange={(value) => {
                          setAccVariant(value)
                          setAccPackId("")
                        }}
                        placeholder="Accessory"
                        options={quantity.map((variant) => ({
                          value: variant.id,
                          label: `${itemTitle(variant)}${variant.base_unit_symbol ? ` · per ${variant.base_unit_symbol}` : ""} · ${variant.sku}`,
                        }))}
                      />
                    </div>
                    {newItemButton}
                  </div>
                </RecordFieldRow>
                <RecordFieldRow label="Unit" htmlFor="po-aunit">
                  <AppSelect
                    id="po-aunit"
                    value={accPackId}
                    onChange={setAccPackId}
                    placeholder={
                      selectedAccUnit ? `Unit (${selectedAccUnit})` : "Unit"
                    }
                    disabled={!accVariant}
                    options={[
                      {
                        value: "",
                        label: selectedAccUnit
                          ? `Unit (${selectedAccUnit})`
                          : "Unit",
                      },
                      ...selectedAccPacks.map((pack) => ({
                        value: pack.id,
                        label: `${pack.name} (${pack.symbol}) · ${pack.stock_numerator}/${pack.stock_denominator} ${selectedAccUnit ?? "stock"}`,
                      })),
                    ]}
                  />
                  {selectedAccPack ? (
                    <FieldDescription>
                      <bdi dir="ltr">
                        1 {selectedAccPack.symbol} ={" "}
                        {selectedAccPack.stock_numerator}/
                        {selectedAccPack.stock_denominator}{" "}
                        {selectedAccUnit ?? "stock"}
                      </bdi>
                    </FieldDescription>
                  ) : null}
                </RecordFieldRow>
                <RecordFieldRow
                  label={`Quantity${
                    selectedAccPack
                      ? ` (${selectedAccPack.symbol})`
                      : selectedAccUnit
                        ? ` (${selectedAccUnit})`
                        : ""
                  }`}
                  htmlFor="po-aqty"
                >
                  <Input
                    id="po-aqty"
                    inputMode="decimal"
                    value={accQty}
                    onChange={(event) => setAccQty(event.target.value)}
                    autoComplete="off"
                  />
                </RecordFieldRow>
                <RecordFieldRow
                  label={`Unit cost${selectedAccPack ? ` per ${selectedAccPack.symbol}` : ""}`}
                  htmlFor="po-acost"
                >
                  <Input
                    id="po-acost"
                    inputMode="decimal"
                    placeholder="0.00"
                    value={accCost}
                    onChange={(event) => setAccCost(event.target.value)}
                    autoComplete="off"
                  />
                </RecordFieldRow>
                <RecordFieldRow label="Batch number" htmlFor="po-alot">
                  <Input
                    id="po-alot"
                    value={accLot}
                    onChange={(event) => setAccLot(event.target.value)}
                    autoComplete="off"
                    placeholder="Needed if the item tracks batches"
                  />
                </RecordFieldRow>
                <RecordFieldRow label="Expiry" htmlFor="po-aexp">
                  <Input
                    id="po-aexp"
                    value={accExpiry}
                    onChange={(event) => setAccExpiry(event.target.value)}
                    autoComplete="off"
                    placeholder="YYYY-MM-DD, if the item expires"
                  />
                </RecordFieldRow>
                <div className="pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void addAccessory()}
                  >
                    Add accessory
                  </Button>
                </div>
              </FieldGroup>
            </TabsContent>
          </Tabs>
          <div className="flex min-w-0 flex-col gap-2 pt-4">
            <div className="flex items-baseline justify-between gap-3">
              <span
                id="purchase-items-title"
                className="text-sm text-foreground/70"
              >
                Added items
              </span>
              <span className="text-sm text-muted-foreground">
                {lineSummary}
              </span>
            </div>
            {devices.length > 0 || accessories.length > 0 ? (
              <RecordPanel divided aria-labelledby="purchase-items-title">
                {devices.map((device, index) => (
                  <div
                    key={`${device.variant_id}-${index}`}
                    className="flex items-center justify-between gap-3 px-3 py-3 text-sm"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium">
                        {lineTitle(serialized, device.variant_id, "Device")}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Device · <MoneyText value={device.unit_cost} />
                      </p>
                      <div className="flex flex-wrap gap-x-3 text-sm">
                        {device.identifiers.map(
                          (identifier, identifierIndex) => (
                            <DeviceIdentifierValue
                              key={`${identifier.identifier_type}-${identifier.value}`}
                              value={identifier.value}
                              label={`Device ${index + 1} ${identifier.identifier_type === "imei" ? `IMEI ${identifierIndex + 1}` : "Serial"}`}
                            />
                          )
                        )}
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setDevices((current) =>
                          current.filter((_, itemIndex) => itemIndex !== index)
                        )
                      }
                    >
                      Remove
                    </Button>
                  </div>
                ))}
                {accessories.map((line, index) => (
                  <div
                    key={`${line.variant_id}-${index}`}
                    className="flex items-center justify-between gap-3 px-3 py-3 text-sm"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium">
                        {lineTitle(quantity, line.variant_id, "Accessory")}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Accessory · × {line.quantity}{" "}
                        {line.pack_version_id
                          ? ((unitProfiles.data ?? [])
                              .flatMap((profile) => profile.packs)
                              .find((pack) => pack.id === line.pack_version_id)
                              ?.symbol ?? "pack")
                          : (quantity.find(
                              (variant) => variant.id === line.variant_id
                            )?.base_unit_symbol ?? "unit")}{" "}
                        · <MoneyText value={line.unit_cost} />
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setAccessories((current) =>
                          current.filter((_, itemIndex) => itemIndex !== index)
                        )
                      }
                    >
                      Remove
                    </Button>
                  </div>
                ))}
              </RecordPanel>
            ) : null}
            {problems.items ? <FieldError>{problems.items}</FieldError> : null}
          </div>
        </RecordFieldSection>

        <RecordFieldSection title="Payment">
          <SettlementFields
            value={settlement}
            onChange={setSettlement}
            allowOnAccount
            showCashSession
          />
          {problems.payment ? (
            <FieldError>{problems.payment}</FieldError>
          ) : null}
          <RecordFieldRow label="Note" htmlFor="po-memo">
            <Input
              id="po-memo"
              value={memo}
              onChange={(event) => setMemo(event.target.value)}
              autoComplete="off"
              maxLength={500}
              placeholder="Optional"
            />
          </RecordFieldRow>
        </RecordFieldSection>

        {mutation.error ? (
          <ErrorAlert error={mutation.error} title="Not saved" />
        ) : null}
      </RecordSections>
    </fieldset>
  )

  return (
    <RecordAddSheet
      icon={ShoppingBag01Icon}
      open={open}
      onOpenChange={(next) => {
        // A save that is pending or unconfirmed keeps the sheet open.
        if (!next && blockRetainedPosting()) return
        onOpenChange(next)
      }}
      onCloseComplete={postedPurchase ? resetDraft : undefined}
      title="New purchase"
      description="Stock you received now"
      keepMounted
      dirty={dirty}
      onDiscard={resetDraft}
      pending={mutation.isPending}
      form={
        postedPurchase
          ? undefined
          : { onSubmit: submitPurchase, noValidate: true }
      }
      footer={
        postedPurchase ? (
          <RecordAddFooter>
            <Button type="button" variant="outline" onClick={resetDraft}>
              Receive another
            </Button>
            {onViewPurchase ? (
              <Button
                type="button"
                onClick={() => onViewPurchase(postedPurchase.id)}
              >
                View purchase
              </Button>
            ) : (
              <Button
                role="link"
                nativeButton={false}
                render={
                  <Link
                    to="/documents/$documentId"
                    params={{ documentId: postedPurchase.id }}
                  />
                }
              >
                View purchase
              </Button>
            )}
          </RecordAddFooter>
        ) : (
          <RecordAddFooter
            summary={
              <>Total {draftTotal ? <MoneyText value={draftTotal} /> : "—"}</>
            }
          >
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? (
                <>
                  <Spinner data-icon="inline-start" />
                  Saving…
                </>
              ) : uncertain ? (
                "Try again"
              ) : (
                "Save purchase"
              )}
            </Button>
          </RecordAddFooter>
        )
      }
    >
      {quickAddSheets}
      {savedBody ?? formBody}
    </RecordAddSheet>
  )
}

import {
  PostingDateFields,
  PostingDateNotice,
} from "@/components/posting-date-fields"
import { useTransactionDate } from "@/lib/use-transaction-date"
import { businessQueryKey, sessionRuntime } from "@/lib/session-runtime"
import type { TransactionDateInput } from "@/lib/transaction-date"
import { cn } from "@/lib/utils"
import { RecordPanel } from "@/components/ui/record-panel"
import {
  InputGroup,
  InputGroupInput,
  InputGroupAddon,
  InputGroupButton,
} from "@/components/ui/input-group"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Add01Icon,
  BarcodeScanIcon,
  CircleQuestionMarkIcon,
  Search01Icon,
  ShoppingCart01Icon,
} from "@hugeicons/core-free-icons"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { Link } from "@tanstack/react-router"
import { toast } from "sonner"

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
import { AppSelect } from "@/components/app-select"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer"
import { FormSheet } from "@/components/form-sheet"
import { MoneyText } from "@/components/money-text"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { PostingReview } from "@/components/posting-review"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { SettlementFields } from "@/components/settlement-fields"
import { Badge } from "@/components/ui/badge"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  fetchCashSessions,
  fetchDevices,
  fetchVariantByBarcode,
  fetchParties,
  fetchOpenPeriods,
  fetchServices,
  fetchSettings,
  fetchVariantUnitProfiles,
  fetchVariants,
  fetchWarrantyPolicies,
  postSale,
  previewPromotions,
  resolvePrice,
  validateCatalogConversion,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { ApiRequestError } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import {
  readKeyboardWedgeConfig,
  shouldSubmitKeyboardWedge,
} from "@/lib/keyboard-wedge"
import {
  addMoney,
  isQuantityString,
  isWholeQuantity,
  moneyEqual,
  multiplyMoneyByQuantity,
  parseStaffMoney,
  quantityPositive,
  subMoney,
} from "@/lib/money"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import { useIsMobile } from "@/hooks/use-mobile"
import {
  buildSettlements,
  EMPTY_SETTLEMENT,
  hasValidSettlements,
  settlementsDraftTotal,
  type SettlementDraft,
} from "@/lib/settlement"
import type {
  DocumentView,
  Party,
  ResolvedPrice,
  SaleLineInput,
  SellCustomer,
  SellService,
  SellVariant,
  Variant,
} from "@/lib/types"

import { SellCart, type CartLine, type ConversionPreview } from "./sell-cart"
import { IdentifierCameraScanner } from "./identifier-camera-scanner"
import { DeviceSalePreview } from "./device-sale-preview"
import { QuickPartySheet } from "@/features/parties/quick-party-sheet"

const transactionUnitPriceSource: ResolvedPrice = {
  price: null,
  source_type: "transaction_unit_manual",
  source_label: "Authorized transaction-unit override",
  price_group_id: null,
}

function isStalePromotionPreview(error: unknown): boolean {
  return (
    error instanceof ApiRequestError &&
    error.status === 409 &&
    error.code === "conflict" &&
    error.message ===
      "promotion preview changed; refresh promotion review and retry"
  )
}

// Only established application rejection pairs can release an initial attempt.
// The rollback 409 codes follow locked idempotency replay before validation.
// Any later rejection retains an earlier unknown outcome and its exact command.
function isRecognizedSaleRejection(error: unknown): boolean {
  if (!(error instanceof ApiRequestError)) return false
  switch (error.status) {
    case 400:
      return (
        error.code === "validation_failed" ||
        error.code === "unbalanced_journal"
      )
    case 401:
      return error.code === "unauthenticated"
    case 403:
      return error.code === "forbidden" || error.code === "csrf_rejected"
    case 404:
      return error.code === "not_found"
    case 409:
      return (
        error.code === "conflict" ||
        error.code === "period_closed" ||
        error.code === "version_conflict"
      )
    default:
      return false
  }
}

type SaleCommand = TransactionDateInput & {
  idempotency_key: string
  period_id: string
  party_id: string | null
  memo: string | null
  discount_amount: string
  warranty_policy_id: string | null
  promotion_preview_token: string | null
  manual_discount_reason?: string
  credit_override_reason?: string
  lines: SaleLineInput[]
  settlements: ReturnType<typeof buildSettlements>
}

function lineAmount(line: CartLine): string | null {
  try {
    if (line.kind === "accessory") {
      return multiplyMoneyByQuantity(line.unit_price, line.quantity)
    }
    return line.unit_price
  } catch {
    return null
  }
}

type EditedLinePrice = Pick<
  CartLine,
  "unit_price" | "price_overridden" | "price_needs_confirmation"
>

// Leaving the price unchanged on a line that follows the saved price adopts a
// moved saved price for explicit review instead of a silent override.
function editedLinePrice(
  line: CartLine,
  enteredPrice: string,
  resolved: ResolvedPrice
): EditedLinePrice {
  const priceUnchanged = moneyEqual(enteredPrice, line.unit_price)
  if (
    priceUnchanged &&
    !line.price_overridden &&
    resolved.price &&
    !moneyEqual(resolved.price, line.unit_price)
  ) {
    return {
      unit_price: resolved.price,
      price_overridden: false,
      price_needs_confirmation: true,
    }
  }
  return {
    unit_price: enteredPrice,
    price_overridden: Boolean(
      resolved.price && !moneyEqual(enteredPrice, resolved.price)
    ),
    price_needs_confirmation: priceUnchanged
      ? line.price_needs_confirmation
      : true,
  }
}

function cartPreviewKey(lines: CartLine[]) {
  return lines
    .map(
      (line) =>
        `${line.kind}:${line.kind === "service" ? line.service_id : line.variant_id}:${lineAmount(line) ?? ""}`
    )
    .join("|")
}

export function SellWorkspace({
  open,
  onOpenChange,
  onStartAnother,
  onCompleted,
  initialReplacementFor,
  returnFocusRef,
  onGuardChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onStartAnother: () => void
  onCompleted: () => void
  initialReplacementFor?: string
  returnFocusRef?: RefObject<HTMLElement | null>
  onGuardChange?: (guarded: boolean) => void
}) {
  const { user } = useAuth()
  const isMobile = useIsMobile()
  const canOverridePrice = user ? isBooksRole(user.role) : false
  const queryClient = useQueryClient()
  const [discardOpen, setDiscardOpen] = useState(false)
  const [postedSale, setPostedSale] = useState<DocumentView | null>(null)
  const taskEpoch = useRef(sessionRuntime.getSnapshot().epoch)
  const attemptedCommand = useRef<SaleCommand | null>(null)
  const dispatchPending = useRef(false)
  const outcomeUnknown = useRef(false)
  const authoritativeSuccess = useRef(false)
  const [uncertain, setUncertain] = useState(false)
  const [attemptedReview, setAttemptedReview] = useState<
    { label: string; value: ReactNode }[] | null
  >(null)
  const itemEntryRef = useRef<HTMLElement | null>(null)
  const cartRef = useRef<HTMLHeadingElement | null>(null)
  const [quickCustomerOpen, setQuickCustomerOpen] = useState(false)
  const [cartEditPending, setCartEditPending] = useState(false)
  const handleCartEditPending = useCallback(
    (pending: boolean) => setCartEditPending(pending),
    []
  )
  const [checkoutStep, setCheckoutStep] = useState(0)
  const previousCheckoutStep = useRef(0)
  const [itemTab, setItemTab] = useState("device")
  const [addedItemMessage, setAddedItemMessage] = useState("")
  const periods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
  })
  const parties = useQuery<(SellCustomer | Party)[]>({
    queryKey: keys.sellCustomers,
    queryFn: fetchParties,
  })
  const variants = useQuery<(SellVariant | Variant)[]>({
    queryKey: keys.sellVariants,
    queryFn: () => fetchVariants(),
  })
  const unitProfiles = useQuery({
    queryKey: keys.catalogUnitProfiles,
    queryFn: fetchVariantUnitProfiles,
    enabled: itemTab === "accessory",
  })
  const services = useQuery<SellService[]>({
    queryKey: keys.sellServices,
    queryFn: fetchServices,
  })
  const cash = useQuery({
    queryKey: keys.sellCash,
    queryFn: fetchCashSessions,
  })
  const warranties = useQuery({
    queryKey: keys.warranties,
    queryFn: fetchWarrantyPolicies,
    enabled: open && checkoutStep >= 1,
  })
  const settings = useQuery({ queryKey: keys.settings, queryFn: fetchSettings })

  const [periodId, setPeriodId] = useState("")
  const [partyId, setPartyId] = useState("")
  const [promotionReviewRequired, setPromotionReviewRequired] = useState(false)
  const [pendingPartyId, setPendingPartyId] = useState<string | null>(null)
  const customerChangeSequence = useRef(0)
  const [warrantyId, setWarrantyId] = useState("")
  const [discount, setDiscount] = useState("0.00")
  const [manualDiscountReason, setManualDiscountReason] = useState("")
  const [memo, setMemo] = useState("")
  const [creditOverrideReason, setCreditOverrideReason] = useState("")
  const [lookup, setLookup] = useState("")
  const [identifierScannerOpen, setIdentifierScannerOpen] = useState(false)
  const [barcodeScan, setBarcodeScan] = useState("")
  const [accessoryBarcodeOpen, setAccessoryBarcodeOpen] = useState(false)
  const accessoryBarcodeTriggerRef = useRef<HTMLButtonElement>(null)
  const wasAccessoryBarcodeOpen = useRef(false)
  const [barcodeScanError, setBarcodeScanError] = useState<string | null>(null)
  const [barcodeScanPending, setBarcodeScanPending] = useState(false)
  const [price, setPrice] = useState("")
  const [deviceAddPending, setDeviceAddPending] = useState(false)
  const deviceAddInFlight = useRef(false)
  const [accessoryId, setAccessoryId] = useState("")
  const [accessoryPackId, setAccessoryPackId] = useState("")
  const [accessoryConversion, setAccessoryConversion] =
    useState<ConversionPreview | null>(null)
  const [accessoryQty, setAccessoryQty] = useState("1")
  const [accessoryPrice, setAccessoryPrice] = useState("")
  const [accessoryPricingError, setAccessoryPricingError] = useState<
    string | null
  >(null)
  const [accessoryQuantityError, setAccessoryQuantityError] = useState<
    string | null
  >(null)
  const [accessoryPriceError, setAccessoryPriceError] = useState<string | null>(
    null
  )
  const [accessoryPricingPending, setAccessoryPricingPending] = useState(false)
  const [accessoryAddPending, setAccessoryAddPending] = useState(false)
  const accessoryAddInFlight = useRef(false)
  const accessoryPriceRequest = useRef(0)
  const accessoryPriceEdit = useRef(0)
  const [accessoryPriceSource, setAccessoryPriceSource] =
    useState<ResolvedPrice | null>(null)
  const [serviceId, setServiceId] = useState("")
  const [servicePrice, setServicePrice] = useState("")
  const [servicePricingError, setServicePricingError] = useState<string | null>(
    null
  )
  const [servicePriceError, setServicePriceError] = useState<string | null>(
    null
  )
  const [servicePricingPending, setServicePricingPending] = useState(false)
  const [serviceAddPending, setServiceAddPending] = useState(false)
  const serviceAddInFlight = useRef(false)
  const servicePriceRequest = useRef(0)
  const servicePriceEdit = useRef(0)
  const [servicePriceSource, setServicePriceSource] =
    useState<ResolvedPrice | null>(null)
  const [lines, setLines] = useState<CartLine[]>([])
  const [settlement, setSettlement] =
    useState<SettlementDraft>(EMPTY_SETTLEMENT)
  const [idempotencyKey] = useState(() => newIdempotencyKey("si"))
  const [lookupError, setLookupError] = useState<string | null>(null)
  const transactionDate = useTransactionDate(periodId, {
    workflow: "sale",
    variantIds: lines.flatMap((line) =>
      line.kind === "accessory" ? [line.variant_id] : []
    ),
    unsupportedReason: initialReplacementFor
      ? "Replacement sales support today’s transaction date only."
      : lines.some((line) => line.kind === "device") || warrantyId
        ? "Warranty-creating device sales support today’s transaction date only."
        : buildSettlements(settlement, true).some(
              (entry) =>
                entry.method === "cash" || entry.method === "card_terminal"
            )
          ? "Historical sales require bank transfer or on-account settlement."
          : null,
  })

  const openPeriodOptions = useMemo(
    () =>
      (periods.data ?? []).map((period) => ({
        value: period.id,
        label: period.name,
      })),
    [periods.data]
  )
  const customerOptions = useMemo(
    () =>
      (parties.data ?? [])
        .filter((party) => party.is_customer && party.is_active)
        .map((party) => ({
          value: party.id,
          label: party.display_name,
        })),
    [parties.data]
  )
  const accessoryOptions = useMemo(
    () =>
      (variants.data ?? [])
        .filter(
          (variant) => variant.tracking_mode === "quantity" && variant.is_active
        )
        .map((variant) => ({
          value: variant.id,
          label: `${variant.sku} ${variant.name}${variant.base_unit_symbol ? ` · per ${variant.base_unit_symbol}` : ""}`,
        })),
    [variants.data]
  )
  const selectedAccessoryProfile = (unitProfiles.data ?? []).find(
    (profile) => profile.variant_id === accessoryId
  )
  const selectedAccessoryVariant = variants.data?.find(
    (variant) => variant.id === accessoryId
  )
  const selectedAccessoryPacks = (selectedAccessoryProfile?.packs ?? []).filter(
    (pack) => pack.is_active
  )
  const selectedAccessoryPack = selectedAccessoryPacks.find(
    (pack) => pack.id === accessoryPackId
  )

  const serviceOptions = useMemo(
    () =>
      (services.data ?? [])
        .filter((service) => service.is_active)
        .map((service) => ({ value: service.id, label: service.name })),
    [services.data]
  )
  const openSession = (cash.data ?? []).find(
    (session) => session.status === "open"
  )

  async function resolveForCart(
    kind: "variant" | "service",
    id: string,
    enteredPrice: string
  ) {
    const resolved = await resolvePrice(kind, id, partyId || undefined)
    const entered = enteredPrice.trim()
      ? parseStaffMoney(enteredPrice)
      : resolved.price
    if (!entered) {
      throw new Error(
        "No saved price. Enter a QAR price with at most 2 decimals"
      )
    }
    const overridden = Boolean(resolved.price && entered !== resolved.price)
    if (overridden && !canOverridePrice) {
      throw new Error("Only an owner or accountant can override a saved price")
    }
    return { resolved, unitPrice: entered, overridden }
  }

  function clearAccessoryDraft() {
    accessoryPriceRequest.current += 1
    accessoryPriceEdit.current += 1
    setAccessoryId("")
    setAccessoryPackId("")
    setAccessoryConversion(null)
    setAccessoryQty("1")
    setAccessoryPrice("")
    setAccessoryPriceSource(null)
    setAccessoryPricingError(null)
    setAccessoryQuantityError(null)
    setAccessoryPriceError(null)
    setAccessoryPricingPending(false)
  }

  async function loadAccessoryPrice(
    variantId: string,
    customerId: string,
    editVersion: number
  ) {
    const request = accessoryPriceRequest.current + 1
    accessoryPriceRequest.current = request
    setAccessoryPricingPending(true)
    setAccessoryPricingError(null)
    setAccessoryPriceSource(null)
    try {
      const resolved = await resolvePrice(
        "variant",
        variantId,
        customerId || undefined
      )
      if (accessoryPriceRequest.current !== request) return
      setAccessoryPriceSource(resolved)
      if (accessoryPriceEdit.current === editVersion) {
        setAccessoryPrice(resolved.price ?? "")
      }
    } catch (error) {
      if (accessoryPriceRequest.current !== request) return
      setAccessoryPriceSource(null)
      setAccessoryPricingError(
        error instanceof ApiRequestError
          ? error.message
          : "Could not load saved price"
      )
    } finally {
      if (accessoryPriceRequest.current === request) {
        setAccessoryPricingPending(false)
      }
    }
  }

  function selectAccessory(variantId: string) {
    accessoryPriceRequest.current += 1
    accessoryPriceEdit.current += 1
    setAccessoryId(variantId)
    setAccessoryPackId("")
    setAccessoryConversion(null)
    setAccessoryPrice("")
    setAccessoryPriceSource(null)
    setAccessoryPricingError(null)
    setAccessoryQuantityError(null)
    setAccessoryPriceError(null)
    setAccessoryPricingPending(false)
    if (variantId) {
      void loadAccessoryPrice(variantId, partyId, accessoryPriceEdit.current)
    }
  }

  function selectAccessoryUnit(packVersionId: string) {
    accessoryPriceRequest.current += 1
    accessoryPriceEdit.current += 1
    setAccessoryPackId(packVersionId)
    setAccessoryConversion(null)
    setAccessoryPrice("")
    setAccessoryPricingError(null)
    setAccessoryPriceError(null)
    setAccessoryPricingPending(false)
    if (packVersionId) {
      if (canOverridePrice) {
        setAccessoryPriceSource(transactionUnitPriceSource)
      } else {
        setAccessoryPriceSource(null)
        setAccessoryPricingError(
          "Only an owner or accountant can set a transaction-unit pack price"
        )
      }
      return
    }
    setAccessoryPriceSource(null)
    if (accessoryId) {
      void loadAccessoryPrice(accessoryId, partyId, accessoryPriceEdit.current)
    }
  }

  function clearServiceDraft() {
    servicePriceRequest.current += 1
    servicePriceEdit.current += 1
    setServiceId("")
    setServicePrice("")
    setServicePriceSource(null)
    setServicePricingError(null)
    setServicePriceError(null)
    setServicePricingPending(false)
  }

  async function loadServicePrice(
    selectedServiceId: string,
    customerId: string,
    editVersion: number
  ) {
    const request = servicePriceRequest.current + 1
    servicePriceRequest.current = request
    setServicePricingPending(true)
    setServicePricingError(null)
    setServicePriceSource(null)
    try {
      const resolved = await resolvePrice(
        "service",
        selectedServiceId,
        customerId || undefined
      )
      if (servicePriceRequest.current !== request) return
      setServicePriceSource(resolved)
      if (servicePriceEdit.current === editVersion) {
        setServicePrice(resolved.price ?? "")
      }
    } catch (error) {
      if (servicePriceRequest.current !== request) return
      setServicePriceSource(null)
      setServicePricingError(
        error instanceof ApiRequestError
          ? error.message
          : "Could not load saved price"
      )
    } finally {
      if (servicePriceRequest.current === request) {
        setServicePricingPending(false)
      }
    }
  }

  function selectService(selectedServiceId: string) {
    servicePriceRequest.current += 1
    servicePriceEdit.current += 1
    setServiceId(selectedServiceId)
    setServicePrice("")
    setServicePriceSource(null)
    setServicePricingError(null)
    setServicePriceError(null)
    setServicePricingPending(false)
    if (selectedServiceId) {
      void loadServicePrice(
        selectedServiceId,
        partyId,
        servicePriceEdit.current
      )
    }
  }

  function invalidateUnaddedItemDrafts() {
    clearAccessoryDraft()
    clearServiceDraft()
  }

  async function changeCustomer(nextPartyId: string) {
    if (cartEditPending) {
      toast.error("Finish or cancel the cart edit before changing customer")
      return
    }
    const sequence = customerChangeSequence.current + 1
    customerChangeSequence.current = sequence
    setPendingPartyId(nextPartyId)
    invalidateUnaddedItemDrafts()
    if (!lines.length) {
      setPartyId(nextPartyId)
      setPendingPartyId(null)
      return
    }
    try {
      const repriced = await Promise.all(
        lines.map(async (line) => {
          if (line.kind === "accessory" && line.pack_version_id) {
            return line
          }
          const kind = line.kind === "service" ? "service" : "variant"
          const id = line.kind === "service" ? line.service_id : line.variant_id
          const resolved = await resolvePrice(
            kind,
            id,
            nextPartyId || undefined
          )
          if (line.price_overridden) {
            return {
              ...line,
              price_source: resolved,
              price_overridden: Boolean(
                resolved.price && line.unit_price !== resolved.price
              ),
              price_needs_confirmation: line.price_needs_confirmation,
            }
          }
          const retainedPrice = resolved.price ?? line.unit_price
          return {
            ...line,
            unit_price: retainedPrice,
            price_source: resolved,
            price_overridden: false,
            price_needs_confirmation:
              resolved.price === null
                ? true
                : moneyEqual(retainedPrice, line.unit_price)
                  ? line.price_needs_confirmation
                  : false,
          }
        })
      )
      if (customerChangeSequence.current !== sequence) return
      setPartyId(nextPartyId)
      setLines(repriced)
      setPendingPartyId(null)
    } catch (error) {
      if (customerChangeSequence.current !== sequence) return
      setPendingPartyId(null)
      toast.error(
        error instanceof ApiRequestError
          ? error.message
          : "Could not refresh customer pricing"
      )
    }
  }

  const draftGross = useMemo(() => {
    const amounts = lines.map(lineAmount)
    if (amounts.some((amount) => amount === null)) {
      return null
    }
    try {
      return (amounts as string[]).reduce(
        (sum, amount) => addMoney(sum, amount),
        "0.00"
      )
    } catch {
      return null
    }
  }, [lines])

  useEffect(() => {
    if (wasAccessoryBarcodeOpen.current && !accessoryBarcodeOpen) {
      accessoryBarcodeTriggerRef.current?.focus({ preventScroll: true })
    }
    wasAccessoryBarcodeOpen.current = accessoryBarcodeOpen
  }, [accessoryBarcodeOpen])

  useEffect(() => {
    if (!open || previousCheckoutStep.current === checkoutStep) return
    previousCheckoutStep.current = checkoutStep
    const frame = window.requestAnimationFrame(() => {
      const sheet = document.querySelector<HTMLElement>(
        '[data-slot="sheet-content"], [data-slot="drawer-popup"]'
      )
      sheet
        ?.querySelector<HTMLElement>(
          '[data-slot="sheet-title"], [data-slot="drawer-title"]'
        )
        ?.focus({ preventScroll: true })
      const body = sheet?.querySelector<HTMLElement>(
        '[data-slot="form-sheet-body"]'
      )
      if (body) body.scrollTop = 0
    })
    return () => window.cancelAnimationFrame(frame)
  }, [open, checkoutStep])

  const cartKey = cartPreviewKey(lines)
  const [debouncedCartKey, setDebouncedCartKey] = useState(cartKey)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedCartKey(cartKey), 300)
    return () => window.clearTimeout(timer)
  }, [cartKey, partyId])
  const cartSettled = cartKey === debouncedCartKey
  const promotionPreview = useQuery({
    queryKey: businessQueryKey([
      "promotion-preview",
      partyId,
      debouncedCartKey,
    ]),
    queryFn: () =>
      previewPromotions({
        party_id: partyId || null,
        lines: lines.map((line) => ({
          item_kind: line.kind === "service" ? "service" : "variant",
          item_id: line.kind === "service" ? line.service_id : line.variant_id,
          gross: lineAmount(line) ?? "0.00",
        })),
      }),
    enabled: lines.length > 0 && Boolean(draftGross) && cartSettled,
  })

  const promotionNet = promotionPreview.data?.net
  const draftNet = useMemo(() => {
    const discountMoney = parseStaffMoney(discount.trim() || "0.00")
    if (
      !draftGross ||
      !discountMoney ||
      promotionPreview.isPending ||
      promotionPreview.isError
    ) {
      return null
    }
    try {
      // A manual document discount replaces automatic promotions; it never stacks.
      return subMoney(
        discountMoney !== "0.00" ? draftGross : (promotionNet ?? draftGross),
        discountMoney
      )
    } catch {
      return null
    }
  }, [
    draftGross,
    discount,
    promotionNet,
    promotionPreview.isPending,
    promotionPreview.isError,
  ])

  const saleMutation = useMutation({
    mutationFn: async (command: SaleCommand) => {
      const document = await postSale(command)
      if (
        !document ||
        typeof document.id !== "string" ||
        !document.id ||
        typeof document.doc_number !== "string" ||
        !document.doc_number
      ) {
        throw new ApiRequestError(
          "Posted sale response is unavailable. Retry the same sale.",
          502
        )
      }
      return document
    },
    onError: (error) => {
      if (
        sessionRuntime.getSnapshot().epoch !== taskEpoch.current ||
        authoritativeSuccess.current
      )
        return
      const keepCommand =
        outcomeUnknown.current || !isRecognizedSaleRejection(error)
      outcomeUnknown.current = keepCommand
      setUncertain(keepCommand)
      if (keepCommand) return
      attemptedCommand.current = null
      setAttemptedReview(null)
      void transactionDate.refresh()
      if (isStalePromotionPreview(error)) {
        setPromotionReviewRequired(true)
        setCheckoutStep(1)
        void queryClient.invalidateQueries({
          queryKey: businessQueryKey(["promotion-preview"]),
        })
      }
    },
    onSettled: () => {
      dispatchPending.current = false
      if (sessionRuntime.getSnapshot().epoch === taskEpoch.current)
        onGuardChange?.(attemptedCommand.current !== null)
    },
    onSuccess: async (document) => {
      authoritativeSuccess.current = true
      attemptedCommand.current = null
      outcomeUnknown.current = false
      setUncertain(false)
      setAttemptedReview(null)
      toast.success(`Posted ${document.doc_number}`)
      queryClient.setQueryData(keys.document(document.id), document)
      transactionDate.reset()
      void transactionDate.refresh()
      setPostedSale(document)
      onCompleted()
      // Refresh the page beneath the panel as well as stock, till and balances.
      const refreshResults = await Promise.allSettled(
        [
          ["documents"],
          ["devices"],
          keys.variants,
          keys.sellVariants,
          keys.cash,
          keys.sellCash,
          keys.parties,
          keys.sellCustomers,
          keys.homeSummary,
          keys.operationalAlerts,
          ["reports"],
          ["due-queue"],
          keys.deviceWarranties,
        ].map((queryKey) => queryClient.invalidateQueries({ queryKey }))
      )
      if (
        sessionRuntime.getSnapshot().epoch === taskEpoch.current &&
        refreshResults.some((result) => result.status === "rejected")
      )
        toast.error("Sale posted. Some displayed data could not refresh.")
    },
  })

  async function scanBarcode() {
    const barcode = barcodeScan.trim()
    if (!barcode) {
      setBarcodeScanError("Scan or enter a barcode first")
      return
    }

    setBarcodeScanPending(true)
    setBarcodeScanError(null)
    try {
      const variant = await fetchVariantByBarcode(barcode)
      if (variant.tracking_mode !== "quantity") {
        setBarcodeScanError(
          "Barcode resolved to a serialized item. Use the Device tab's IMEI or serial field."
        )
        return
      }
      setItemTab("accessory")
      selectAccessory(variant.id)
      setBarcodeScan("")
      setAccessoryBarcodeOpen(false)
    } catch {
      setBarcodeScanError(
        "Barcode was not found. Check saved catalog barcode and scanner settings."
      )
    } finally {
      setBarcodeScanPending(false)
    }
  }

  async function addDevice() {
    if (deviceAddInFlight.current) return
    setLookupError(null)
    setAddedItemMessage("")
    const code = lookup.trim()
    if (!code) {
      setLookupError("Scan or type IMEI or serial")
      return
    }
    deviceAddInFlight.current = true
    setDeviceAddPending(true)
    try {
      const byImei = await fetchDevices({ imei: code })
      const bySerial = byImei.length
        ? byImei
        : await fetchDevices({ serial: code })
      const device = bySerial[0]
      if (bySerial.length > 1) {
        setLookupError(
          "Multiple devices match this serial. Use a unique identifier."
        )
        return
      }
      if (!device) {
        setLookupError("No device for that identifier")
        return
      }
      if (device.status !== "available") {
        setLookupError(`Device is ${device.status}, not available`)
        return
      }
      if (
        lines.some(
          (line) => line.kind === "device" && line.device_id === device.id
        )
      ) {
        setLookupError("Device already in cart")
        return
      }
      const ident =
        device.identifiers.map((item) => item.value).join(" / ") || device.id
      const priced = await resolveForCart("variant", device.variant_id, price)
      setLines((current) => [
        ...current,
        {
          key: device.id,
          kind: "device",
          device_id: device.id,
          variant_id: device.variant_id,
          identifier: ident,
          label:
            variants.data?.find((variant) => variant.id === device.variant_id)
              ?.name ?? "Device",
          unit_price: priced.unitPrice,
          price_source: priced.resolved,
          price_overridden: priced.overridden,
          price_needs_confirmation: false,
        },
      ])
      setLookup("")
      setPrice("")
      setAddedItemMessage("Added to cart")
    } catch (error) {
      setLookupError(
        error instanceof ApiRequestError ? error.message : "Lookup failed"
      )
    } finally {
      deviceAddInFlight.current = false
      setDeviceAddPending(false)
    }
  }

  async function addAccessory() {
    if (
      accessoryAddInFlight.current ||
      accessoryPricingPending ||
      accessoryPricingError ||
      !accessoryPriceSource
    ) {
      return
    }
    setAddedItemMessage("")
    const quantity = accessoryQty.trim()
    if (
      !accessoryId ||
      !/^\d+(?:\.\d{1,4})?$/.test(quantity) ||
      Number(quantity) <= 0
    ) {
      setAccessoryQuantityError(
        "Enter a positive quantity with up to 4 decimals"
      )
      return
    }
    const selectedId = accessoryId
    const selectedPack = accessoryPackId || undefined
    const enteredPrice = accessoryPrice
    if (!parseStaffMoney(enteredPrice)) {
      setAccessoryPriceError(
        "Enter a QAR price with no more than 2 decimal places"
      )
      return
    }
    accessoryAddInFlight.current = true
    setAccessoryAddPending(true)
    setAccessoryQuantityError(null)
    setAccessoryPriceError(null)
    try {
      const conversion = selectedPack
        ? await validateCatalogConversion({
            pack_version_id: selectedPack,
            quantity,
          })
        : null
      setAccessoryConversion(conversion)
      const priced = selectedPack
        ? {
            resolved: transactionUnitPriceSource,
            unitPrice: parseStaffMoney(enteredPrice)!,
            overridden: false,
          }
        : await resolveForCart("variant", selectedId, enteredPrice)
      const variant = variants.data?.find((item) => item.id === selectedId)
      setLines((current) => [
        ...current,
        {
          key: crypto.randomUUID(),
          kind: "accessory",
          variant_id: selectedId,
          label: variant ? `${variant.sku} ${variant.name}` : selectedId,
          quantity,
          base_unit_symbol: variant?.base_unit_symbol ?? null,
          stock_precision_class:
            selectedAccessoryProfile?.stock_precision_class ?? null,
          ...(selectedPack
            ? {
                pack_version_id: selectedPack,
                transaction_unit_symbol:
                  selectedAccessoryPack?.symbol ?? "pack",
                conversion: conversion ?? undefined,
              }
            : {}),
          unit_price: priced.unitPrice,
          price_source: priced.resolved,
          price_overridden: priced.overridden,
          price_needs_confirmation: false,
        },
      ])
      clearAccessoryDraft()
      setAddedItemMessage("Added to cart")
    } catch (error) {
      setAccessoryConversion(null)
      if (error instanceof ApiRequestError) {
        if (selectedPack) {
          setAccessoryPriceSource(transactionUnitPriceSource)
          setAccessoryPriceError(error.message)
        } else {
          setAccessoryPriceSource(null)
          setAccessoryPricingError(error.message)
        }
      } else {
        setAccessoryPriceError(
          error instanceof Error ? error.message : "Could not apply price"
        )
      }
    } finally {
      accessoryAddInFlight.current = false
      setAccessoryAddPending(false)
    }
  }

  async function addService() {
    if (
      serviceAddInFlight.current ||
      servicePricingPending ||
      servicePricingError ||
      !servicePriceSource ||
      !serviceId
    ) {
      return
    }
    setAddedItemMessage("")
    const selectedId = serviceId
    const enteredPrice = servicePrice
    if (!parseStaffMoney(enteredPrice)) {
      setServicePriceError("Enter a QAR fee with no more than 2 decimal places")
      return
    }
    serviceAddInFlight.current = true
    setServiceAddPending(true)
    setServicePriceError(null)
    try {
      const priced = await resolveForCart("service", selectedId, enteredPrice)
      const service = services.data?.find((item) => item.id === selectedId)
      setLines((current) => [
        ...current,
        {
          key: crypto.randomUUID(),
          kind: "service",
          service_id: selectedId,
          label: service?.name ?? selectedId,
          unit_price: priced.unitPrice,
          price_source: priced.resolved,
          price_overridden: priced.overridden,
          price_needs_confirmation: false,
        },
      ])
      clearServiceDraft()
      setAddedItemMessage("Added to cart")
    } catch (error) {
      if (error instanceof ApiRequestError) {
        setServicePriceSource(null)
        setServicePricingError(error.message)
      } else {
        setServicePriceError(
          error instanceof Error ? error.message : "Could not apply price"
        )
      }
    } finally {
      serviceAddInFlight.current = false
      setServiceAddPending(false)
    }
  }

  function submitSale() {
    if (
      dispatchPending.current ||
      authoritativeSuccess.current ||
      sessionRuntime.getSnapshot().epoch !== taskEpoch.current
    )
      return
    if (attemptedCommand.current) {
      dispatchPending.current = true
      onGuardChange?.(true)
      saleMutation.mutate(attemptedCommand.current)
      return
    }
    if (!canPost) {
      toast.error(
        "Complete required period, cart, tender match, and customer for on-account sale"
      )
      return
    }
    const payloadLines: SaleLineInput[] = lines.map((line) => {
      if (line.kind === "device") {
        return {
          kind: "device",
          device_id: line.device_id,
          unit_price: line.unit_price,
        }
      }
      if (line.kind === "accessory") {
        return {
          kind: "accessory",
          variant_id: line.variant_id,
          quantity: line.quantity,
          unit_price: line.unit_price,
          ...(line.pack_version_id
            ? { pack_version_id: line.pack_version_id }
            : {}),
        }
      }
      return {
        kind: "service",
        service_id: line.service_id,
        unit_price: line.unit_price,
      }
    })
    const withSession: SettlementDraft = {
      ...settlement,
      cash_session_id: settlement.cash_session_id || openSession?.id || "",
    }
    const settlements = buildSettlements(withSession, true)
    let preparedDate: TransactionDateInput
    try {
      preparedDate = transactionDate.prepare()
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Could not prepare transaction date"
      )
      return
    }
    const command: SaleCommand = {
      ...preparedDate,
      idempotency_key: idempotencyKey,
      period_id: periodId,
      party_id: partyId || null,
      memo: memo || null,
      discount_amount:
        parseStaffMoney(discount.trim() || "0.00") ??
        (discount.trim() || "0.00"),
      warranty_policy_id: warrantyId || null,
      promotion_preview_token: promotionPreview.data?.token ?? null,
      ...(manualDiscountReason.trim()
        ? { manual_discount_reason: manualDiscountReason.trim() }
        : {}),
      ...(creditOverrideReason.trim()
        ? { credit_override_reason: creditOverrideReason.trim() }
        : {}),
      lines: payloadLines,
      settlements,
    }
    command.lines.forEach(Object.freeze)
    command.settlements.forEach(Object.freeze)
    Object.freeze(command.lines)
    Object.freeze(command.settlements)
    Object.freeze(command)
    setAttemptedReview([
      {
        label: "Transaction date",
        value: command.transaction_date ?? transactionDate.reviewDate,
      },
      { label: "Recorded time", value: "Actual server time when posted" },
      {
        label: "Period",
        value:
          openPeriodOptions.find((period) => period.value === command.period_id)
            ?.label ?? "Selected accounting period",
      },
      {
        label: "Customer",
        value:
          customerOptions.find(
            (customer) => customer.value === command.party_id
          )?.label ?? "Walk-in customer",
      },
      ...lines.map((line, index) => ({
        label: `Line ${index + 1} · ${line.label}`,
        value: `${line.kind === "device" ? `${line.identifier} · ` : ""}${line.kind === "accessory" ? line.quantity : "1"} × QAR ${line.unit_price}${line.kind === "accessory" && line.conversion ? ` · ${line.conversion.stock_quantity} ${line.base_unit_symbol ?? "stock"}` : ""}`,
      })),
      { label: "Draft gross", value: <MoneyText value={draftGross!} /> },
      { label: "Draft net", value: <MoneyText value={draftNet!} /> },
      { label: "Tender", value: <MoneyText value={tenderTotal!} /> },
      {
        label: "Tender details",
        value:
          command.settlements
            .map(
              (entry) =>
                `${entry.method.replaceAll("_", " ")} QAR ${entry.amount}${entry.terminal_reference ? ` · ${entry.terminal_reference}` : ""}`
            )
            .join("; ") || "No tender required",
      },
      {
        label: "Manual discount",
        value: <MoneyText value={command.discount_amount} />,
      },
      ...(command.memo ? [{ label: "Memo", value: command.memo }] : []),
      ...(command.backdate_reason
        ? [{ label: "Historical reason", value: command.backdate_reason }]
        : []),
      {
        label: "Server truth",
        value: "Posted document total governs stock and ledger.",
      },
    ])
    attemptedCommand.current = command
    dispatchPending.current = true
    onGuardChange?.(true)
    saleMutation.mutate(command)
  }

  const removeLine = useCallback(
    (key: string) => {
      setLines((current) => current.filter((item) => item.key !== key))
      if (lines.length === 1) {
        itemEntryRef.current
          ?.querySelector<HTMLElement>('input, [role="combobox"]')
          ?.focus({ preventScroll: true })
      }
    },
    [lines.length]
  )
  const acceptScannedIdentifier = useCallback((identifier: string) => {
    setLookup(identifier)
    setLookupError(null)
  }, [])
  const confirmLine = useCallback((key: string) => {
    setLines((current) =>
      current.map((item) =>
        item.key === key ? { ...item, price_needs_confirmation: false } : item
      )
    )
  }, [])

  const saveAccessoryEdit = useCallback(
    async (
      key: string,
      quantity: string,
      unitPrice: string
    ): Promise<string | null> => {
      const line = lines.find(
        (item): item is Extract<CartLine, { kind: "accessory" }> =>
          item.key === key && item.kind === "accessory"
      )
      if (!line) return "Line is no longer in the cart"
      if (!isQuantityString(quantity) || !quantityPositive(quantity)) {
        return "Enter a positive quantity with up to 4 decimals"
      }
      if (
        !line.pack_version_id &&
        line.stock_precision_class === "whole" &&
        !isWholeQuantity(quantity)
      ) {
        return "Whole-unit stock needs an integer quantity"
      }
      const canonicalPrice = parseStaffMoney(unitPrice)
      if (!canonicalPrice) {
        return "Enter a QAR price with no more than 2 decimal places"
      }
      if (line.pack_version_id) {
        if (canonicalPrice !== line.unit_price && !canOverridePrice) {
          return "Only an owner or accountant can set a transaction-unit pack price"
        }
        try {
          const conversion = await validateCatalogConversion({
            pack_version_id: line.pack_version_id,
            quantity,
          })
          setLines((current) =>
            current.map((item) =>
              item.key === key && item.kind === "accessory"
                ? {
                    ...item,
                    quantity,
                    unit_price: canonicalPrice,
                    conversion,
                    price_source: transactionUnitPriceSource,
                    price_overridden: false,
                    price_needs_confirmation:
                      canonicalPrice !== line.unit_price
                        ? true
                        : line.price_needs_confirmation,
                  }
                : item
            )
          )
          return null
        } catch (error) {
          return error instanceof ApiRequestError
            ? error.message
            : "Could not recheck pack conversion"
        }
      }
      try {
        const resolved = await resolvePrice(
          "variant",
          line.variant_id,
          partyId || undefined
        )
        const priced = editedLinePrice(line, canonicalPrice, resolved)
        if (priced.price_overridden && !canOverridePrice) {
          return "Only an owner or accountant can override a saved price"
        }
        setLines((current) =>
          current.map((item) =>
            item.key === key && item.kind === "accessory"
              ? {
                  ...item,
                  quantity,
                  price_source: resolved,
                  ...priced,
                }
              : item
          )
        )
        return null
      } catch (error) {
        return error instanceof Error ? error.message : "Could not apply price"
      }
    },
    [lines, partyId, canOverridePrice]
  )

  const saveServiceEdit = useCallback(
    async (key: string, unitPrice: string): Promise<string | null> => {
      const line = lines.find(
        (item): item is Extract<CartLine, { kind: "service" }> =>
          item.key === key && item.kind === "service"
      )
      if (!line) return "Line is no longer in the cart"
      const canonicalServicePrice = parseStaffMoney(unitPrice)
      if (!canonicalServicePrice) {
        return "Enter a QAR price with no more than 2 decimal places"
      }
      try {
        const resolved = await resolvePrice(
          "service",
          line.service_id,
          partyId || undefined
        )
        const priced = editedLinePrice(line, canonicalServicePrice, resolved)
        if (priced.price_overridden && !canOverridePrice) {
          return "Only an owner or accountant can override a saved price"
        }
        setLines((current) =>
          current.map((item) =>
            item.key === key && item.kind === "service"
              ? {
                  ...item,
                  price_source: resolved,
                  ...priced,
                }
              : item
          )
        )
        return null
      } catch (error) {
        return error instanceof Error ? error.message : "Could not apply price"
      }
    },
    [lines, partyId, canOverridePrice]
  )

  const saveDeviceEdit = useCallback(
    async (key: string, unitPrice: string): Promise<string | null> => {
      const line = lines.find(
        (item): item is Extract<CartLine, { kind: "device" }> =>
          item.key === key && item.kind === "device"
      )
      if (!line) return "Line is no longer in the cart"
      const canonicalDevicePrice = parseStaffMoney(unitPrice)
      if (!canonicalDevicePrice) {
        return "Enter a QAR price with no more than 2 decimal places"
      }
      try {
        const resolved = await resolvePrice(
          "variant",
          line.variant_id,
          partyId || undefined
        )
        const priced = editedLinePrice(line, canonicalDevicePrice, resolved)
        if (priced.price_overridden && !canOverridePrice) {
          return "Only an owner or accountant can override a saved price"
        }
        setLines((current) =>
          current.map((item) =>
            item.key === key && item.kind === "device"
              ? {
                  ...item,
                  price_source: resolved,
                  ...priced,
                }
              : item
          )
        )
        return null
      } catch (error) {
        return error instanceof Error ? error.message : "Could not apply price"
      }
    },
    [lines, partyId, canOverridePrice]
  )

  const checkoutPending =
    saleMutation.isPending ||
    uncertain ||
    pendingPartyId !== null ||
    deviceAddPending ||
    accessoryAddPending ||
    serviceAddPending ||
    cartEditPending
  const loading =
    periods.isPending ||
    parties.isPending ||
    variants.isPending ||
    services.isPending ||
    cash.isPending ||
    settings.isPending

  function changeOpen(next: boolean) {
    if (
      !next &&
      (checkoutPending || dispatchPending.current || attemptedCommand.current)
    )
      return
    if (!next) setCheckoutStep(0)
    onOpenChange(next)
  }

  useEffect(() => {
    if (!open || loading || checkoutStep !== 0 || postedSale) return
    const frame = window.requestAnimationFrame(() => {
      itemEntryRef.current
        ?.querySelector<HTMLElement>(
          'input:not(:disabled), [role="combobox"]:not([aria-disabled="true"])'
        )
        ?.focus({ preventScroll: true })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [open, loading, checkoutStep, postedSale])

  function statusPanel(content: ReactNode) {
    return (
      <FormSheet
        open={open}
        onOpenChange={changeOpen}
        title="New sale"
        description="Your draft is kept when you close this panel."
        presentation="sale"
        size={checkoutStep === 0 && lines.length === 0 ? "lg" : "xl"}
        pending={checkoutPending}
        returnFocusRef={returnFocusRef}
        showMobileClose={false}
        footer={
          <Button
            variant="outline"
            disabled={checkoutPending}
            onClick={() => changeOpen(false)}
          >
            Close
          </Button>
        }
      >
        {content}
      </FormSheet>
    )
  }

  if (postedSale)
    return (
      <FormSheet
        open={open}
        onOpenChange={changeOpen}
        title="Sale posted"
        description={postedSale.doc_number}
        presentation="sale"
        size="xl"
        pending={checkoutPending}
        returnFocusRef={returnFocusRef}
        showMobileClose={false}
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <Button
              variant="outline"
              disabled={checkoutPending}
              onClick={() => changeOpen(false)}
            >
              Done
            </Button>
            <Button disabled={checkoutPending} onClick={onStartAnother}>
              New sale
            </Button>
          </div>
        }
      >
        <Alert>
          <AlertTitle>{postedSale.doc_number} is posted</AlertTitle>
          <AlertDescription>
            The sale, stock and payment entries were saved together. You can
            view or print the receipt, or start another sale.
          </AlertDescription>
        </Alert>
        <Button
          className="mt-4"
          variant="outline"
          nativeButton={false}
          role="link"
          render={
            <Link
              to="/documents/$documentId"
              params={{ documentId: postedSale.id }}
              onClick={() => changeOpen(false)}
            />
          }
        >
          View receipt
        </Button>
      </FormSheet>
    )
  if (loading && !attemptedReview)
    return statusPanel(<LoadingBlock label="Loading sell workspace" />)
  const loadError =
    periods.error ||
    parties.error ||
    variants.error ||
    services.error ||
    cash.error ||
    settings.error
  if (loadError && !attemptedReview) {
    return statusPanel(
      <ErrorAlert
        error={loadError}
        title="Sell status unavailable"
        recovery="Required sell status unavailable. Retry; draft is preserved."
        onRetry={() =>
          void Promise.all([
            periods.refetch(),
            parties.refetch(),
            variants.refetch(),
            services.refetch(),
            cash.refetch(),
            settings.refetch(),
          ])
        }
        isRetrying={
          periods.isFetching ||
          parties.isFetching ||
          variants.isFetching ||
          services.isFetching ||
          cash.isFetching ||
          settings.isFetching
        }
      />
    )
  }

  const settlementEntries = buildSettlements(settlement, true)
  const tenderTotal = settlementsDraftTotal(settlement, true)
  const zeroNet = draftNet === "0.00"
  const hasOnAccount = Boolean(settlement.on_account.trim())
  const canPost = Boolean(
    transactionDate.canPost &&
    periodId &&
    lines.length > 0 &&
    draftNet &&
    cartSettled &&
    promotionPreview.data?.token &&
    !promotionPreview.isPending &&
    !promotionPreview.isError &&
    !promotionReviewRequired &&
    tenderTotal &&
    (zeroNet
      ? settlementEntries.length === 0
      : hasValidSettlements(settlement, true) &&
        moneyEqual(draftNet, tenderTotal)) &&
    (!hasOnAccount || partyId) &&
    pendingPartyId === null &&
    lines.every((line) => !line.price_needs_confirmation)
  )
  const taxStatus = settings.data?.tax_status ?? "not_configured"
  const cartReady = Boolean(lines.length > 0 && draftGross)
  const checkoutTitles = ["New sale", "Payment details", "Review sale"]
  const checkoutTitle = checkoutTitles[checkoutStep] ?? "New sale"

  function openCart() {
    setCheckoutStep(0)
    cartRef.current?.scrollIntoView({ block: "start", behavior: "instant" })
    cartRef.current?.focus({ preventScroll: true })
  }
  const policyHelp = (
    <Popover>
      <PopoverTrigger
        openOnHover
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Sale policies"
          />
        }
      >
        <HugeiconsIcon icon={CircleQuestionMarkIcon} />
      </PopoverTrigger>
      <PopoverContent align="start">
        <PopoverHeader>
          <PopoverTitle>Sale policies</PopoverTitle>
          <PopoverDescription>
            Tax {taxStatus.replaceAll("_", " ")}
          </PopoverDescription>
        </PopoverHeader>
        <p>
          {settings.data?.tax_applied
            ? "Tax follows the shop configuration."
            : "No tax is currently applied."}{" "}
          Warranty terms are saved with the device on sale. Accessory moving
          average is provisional.
        </p>
      </PopoverContent>
    </Popover>
  )

  const checkoutFooter =
    checkoutStep === 0 ? (
      <div className="flex w-full flex-col gap-2">
        <div
          className="flex min-w-0 items-center justify-between gap-3 rounded-lg bg-muted/60 px-3 py-2"
          aria-live="polite"
        >
          <div className="min-w-0">
            <p className="text-sm font-medium">Subtotal</p>
            <p className="text-xs text-muted-foreground">
              {cartReady
                ? `${lines.length} ${lines.length === 1 ? "item" : "items"} in cart`
                : "Add at least one valid item to continue"}
            </p>
          </div>
          <strong className="shrink-0 font-heading text-lg font-semibold tabular-nums">
            {draftGross ? <MoneyText value={draftGross} /> : "—"}
          </strong>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            className="min-w-0 flex-1"
            aria-label="Continue to payment"
            disabled={!cartReady || checkoutPending}
            onClick={() => setCheckoutStep(1)}
          >
            <span aria-hidden="true" className="sm:hidden">
              Continue
            </span>
            <span aria-hidden="true" className="hidden sm:inline">
              Continue to payment
            </span>
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={checkoutPending}
            onClick={() => changeOpen(false)}
          >
            Close
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={checkoutPending}
            onClick={() => setDiscardOpen(true)}
          >
            Discard
          </Button>
        </div>
      </div>
    ) : checkoutStep === 1 ? (
      <div className="flex w-full items-center justify-between gap-3">
        <Button
          type="button"
          variant="outline"
          disabled={checkoutPending}
          onClick={() => setCheckoutStep(0)}
        >
          Back
        </Button>
        <Button
          type="button"
          disabled={!canPost || checkoutPending}
          onClick={() => setCheckoutStep(2)}
        >
          Continue to review
        </Button>
      </div>
    ) : (
      <div className="flex w-full items-center justify-between gap-3">
        <Button
          type="button"
          variant="outline"
          disabled={checkoutPending}
          onClick={() => setCheckoutStep(1)}
        >
          Back
        </Button>
        <Button
          type="button"
          disabled={
            saleMutation.isPending ||
            (!uncertain && (checkoutPending || !canPost))
          }
          onClick={submitSale}
        >
          {saleMutation.isPending ? (
            <>
              <Spinner data-icon="inline-start" />
              Posting…
            </>
          ) : uncertain ? (
            "Retry same sale"
          ) : (
            "Post sale"
          )}
        </Button>
      </div>
    )

  function changeAccessoryBarcodeOpen(open: boolean) {
    setAccessoryBarcodeOpen(open)
    if (open) setBarcodeScanError(null)
  }

  function retryAccessoryVariants() {
    void variants.refetch()
  }

  function retrySellServices() {
    void services.refetch()
  }

  const accessoryBarcodeFields = (
    <>
      <Field data-invalid={Boolean(barcodeScanError)}>
        <FieldLabel htmlFor="sell-barcode-scan">Barcode</FieldLabel>
        <div className="flex gap-2">
          <Input
            id="sell-barcode-scan"
            value={barcodeScan}
            autoComplete="off"
            autoFocus

            onChange={(event) => setBarcodeScan(event.target.value)}
            onKeyDown={(event) => {
              if (
                shouldSubmitKeyboardWedge({
                  key: event.key,
                  suffix: readKeyboardWedgeConfig().suffix,
                  value: barcodeScan,
                  shiftKey: event.shiftKey,
                  altKey: event.altKey,
                  ctrlKey: event.ctrlKey,
                  metaKey: event.metaKey,
                })
              ) {
                event.preventDefault()
                void scanBarcode()
              }
            }}
            disabled={barcodeScanPending}
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="w-9 max-md:w-11"
            aria-label={barcodeScanPending ? "Finding barcode" : "Find barcode"}
            onClick={() => void scanBarcode()}
            disabled={barcodeScanPending}
          >
            {barcodeScanPending ? (
              <Spinner aria-hidden="true" />
            ) : (
              <HugeiconsIcon icon={Search01Icon} size={20} aria-hidden="true" />
            )}
          </Button>
        </div>
        {barcodeScanError ? (
          <p className="text-sm text-destructive" role="alert">
            {barcodeScanError}
          </p>
        ) : null}
      </Field>
      <p className="text-xs text-muted-foreground">
        Keyboard-wedge scanning uses the suffix configured in Settings → Printer
        and scanner.
      </p>
    </>
  )
  const accessoryBarcodeCancelButton = (
    <Button
      type="button"
      variant="outline"
      onClick={() => setAccessoryBarcodeOpen(false)}
    >
      Cancel
    </Button>
  )

  return (
    <>
      <FormSheet
        open={open}
        onOpenChange={changeOpen}
        title={checkoutTitle}
        footer={checkoutFooter}
        footerDensity="compact"
        presentation="sale"
        contentSizing={checkoutStep === 0 ? "content" : "fill"}
        desktopContentSizing="fill"
        showMobileClose={checkoutStep !== 0}
        pending={checkoutPending}
        size={checkoutStep === 0 && lines.length === 0 ? "lg" : "xl"}
        returnFocusRef={returnFocusRef}
      >
        <div
          className={cn(
            "grid min-w-0 gap-6",
            checkoutStep === 0 && lines.length > 0 && "lg:grid-cols-2"
          )}
        >
          <QuickPartySheet
            open={quickCustomerOpen}
            onOpenChange={setQuickCustomerOpen}
            origin="sale"
            kind="customer"
            existingParties={parties.data ?? []}
            onSelected={(createdPartyId) => changeCustomer(createdPartyId)}
          />
          {promotionReviewRequired ? (
            <Alert className="lg:col-span-full">
              <AlertTitle>Promotion review changed</AlertTitle>
              <AlertDescription>
                Server promotion changed. Review renewed amount and tender
                before retrying.
              </AlertDescription>
              <Button
                type="button"
                variant="outline"
                disabled={
                  promotionPreview.isFetching || !promotionPreview.data?.token
                }
                onClick={() => setPromotionReviewRequired(false)}
              >
                {promotionPreview.isFetching
                  ? "Refreshing promotion…"
                  : "Review renewed promotion"}
              </Button>
            </Alert>
          ) : null}
          {initialReplacementFor ? (
            <Alert className="lg:col-span-full">
              <AlertTitle>Separate replacement sale</AlertTitle>
              <AlertDescription>
                This sale was opened from document {initialReplacementFor}. Post
                any return separately; this cart will create its own stock,
                payment, and accounting record and does not net or reverse the
                original.
              </AlertDescription>
            </Alert>
          ) : null}
          {checkoutStep === 0 ? (
            <section
              ref={itemEntryRef}
              aria-label="Add sale items"
              className="flex min-w-0 flex-col gap-4"
            >
              <RecordPanel
                aria-labelledby="sell-add-heading"
                render={<section />}
                variant="plain"
                className="w-full min-w-0"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <h2
                      id="sell-add-heading"
                      className="font-heading text-lg font-semibold md:text-xl"
                    >
                      Add an item
                    </h2>
                    {policyHelp}
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      aria-label={`Open cart, ${lines.length} ${lines.length === 1 ? "item" : "items"}`}
                      onClick={openCart}
                    >
                      <HugeiconsIcon
                        icon={ShoppingCart01Icon}
                        data-icon="inline-start"
                      />
                      Cart <Badge variant="secondary">{lines.length}</Badge>
                    </Button>
                  </div>
                </div>
                <p role="status" className="text-xs font-medium text-primary">
                  {addedItemMessage}
                </p>
                <Tabs
                  className="mt-3 md:mt-5"
                  value={itemTab}
                  onValueChange={(value) => {
                    setItemTab(value)
                    setAddedItemMessage("")
                  }}
                >
                  <TabsList
                    variant="narrow"
                    aria-label="Item to add"
                    className="mb-4 w-full md:mb-5 [&>button]:flex-1"
                  >
                    <TabsTrigger value="device">Device</TabsTrigger>
                    <TabsTrigger value="accessory">Accessory</TabsTrigger>
                    <TabsTrigger value="service">Service</TabsTrigger>
                  </TabsList>
                  <TabsContent value="device" variant="form">
                    <FieldGroup density="form">
                      <Field>
                        <FieldLabel htmlFor="imei-lookup">
                          IMEI or serial
                        </FieldLabel>
                        <InputGroup>
                          <InputGroupInput
                            id="imei-lookup"
                            placeholder="Scan or type identifier"
                            value={lookup}
                            onChange={(event) => {
                              setLookup(event.target.value)
                              setLookupError(null)
                            }}
                            disabled={deviceAddPending}
                            autoComplete="off"
                            onKeyDown={(event) => {
                              if (
                                !event.nativeEvent.isComposing &&
                                !event.repeat &&
                                shouldSubmitKeyboardWedge({
                                  key: event.key,
                                  suffix: readKeyboardWedgeConfig().suffix,
                                  value: lookup,
                                  shiftKey: event.shiftKey,
                                  altKey: event.altKey,
                                  ctrlKey: event.ctrlKey,
                                  metaKey: event.metaKey,
                                })
                              ) {
                                event.preventDefault()
                                void addDevice()
                              }
                            }}
                          />
                          <InputGroupAddon align="inline-end">
                            <InputGroupButton
                              type="button"
                              size="icon-sm"
                              variant="ghost"
                              aria-label="Scan IMEI or serial with camera"
                              aria-haspopup="dialog"
                              aria-expanded={identifierScannerOpen}
                              disabled={deviceAddPending}
                              onClick={() => setIdentifierScannerOpen(true)}
                            >
                              <HugeiconsIcon
                                icon={BarcodeScanIcon}
                                aria-hidden="true"
                              />
                            </InputGroupButton>
                          </InputGroupAddon>
                        </InputGroup>
                      </Field>
                      <DeviceSalePreview
                        identifier={lookup}
                        canViewSuppliers={canOverridePrice}
                      />
                      <Field>
                        <FieldLabel htmlFor="device-price">
                          Unit price (QAR)
                        </FieldLabel>
                        <Input
                          id="device-price"
                          placeholder="0.00"
                          value={price}
                          onChange={(event) => setPrice(event.target.value)}
                          disabled={deviceAddPending}
                          inputMode="decimal"
                          autoComplete="off"
                        />
                      </Field>
                    </FieldGroup>
                    <Button
                      size="lg"
                      type="button"
                      className="mt-2 w-full"
                      disabled={deviceAddPending}
                      onClick={() => void addDevice()}
                    >
                      <HugeiconsIcon icon={Add01Icon} aria-hidden="true" /> Add
                      device
                    </Button>
                    <div aria-live="polite">
                      {lookupError ? (
                        <p role="alert" className="text-sm text-destructive">
                          {lookupError}
                        </p>
                      ) : null}
                    </div>
                  </TabsContent>
                  <TabsContent value="accessory" variant="form">
                    <FieldGroup density="form-compact">
                      <Field>
                        <div className="flex items-center justify-between gap-2">
                          <FieldLabel htmlFor="sell-acc">Accessory</FieldLabel>
                          <Button
                            ref={accessoryBarcodeTriggerRef}
                            type="button"
                            size="icon"
                            variant="outline"
                            className="w-9 max-md:w-11"
                            disabled={accessoryAddPending}
                            aria-label="Scan accessory barcode"
                            aria-haspopup="dialog"
                            aria-expanded={accessoryBarcodeOpen}
                            onClick={() => changeAccessoryBarcodeOpen(true)}
                          >
                            <HugeiconsIcon
                              icon={BarcodeScanIcon}
                              size={18}
                              aria-hidden="true"
                            />
                          </Button>
                        </div>
                        <AppSelect
                          id="sell-acc"
                          value={accessoryId}
                          onChange={selectAccessory}
                          placeholder={
                            variants.isError
                              ? "Accessories unavailable"
                              : variants.isPending
                                ? "Loading accessories…"
                                : accessoryOptions.length === 0
                                  ? "No accessories available"
                                  : "Select accessory"
                          }
                          clearLabel={
                            accessoryId ? "Clear accessory" : undefined
                          }
                          options={accessoryOptions}
                          disabled={
                            accessoryAddPending ||
                            variants.isError ||
                            (variants.isSuccess &&
                              accessoryOptions.length === 0)
                          }
                        />
                        {variants.isError ? (
                          <div className="flex items-center gap-2">
                            <FieldDescription role="alert">
                              Could not load accessories.
                            </FieldDescription>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={retryAccessoryVariants}
                            >
                              Retry
                            </Button>
                          </div>
                        ) : null}
                      </Field>
                      {isMobile ? (
                        <Drawer
                          open={accessoryBarcodeOpen}
                          onOpenChange={changeAccessoryBarcodeOpen}
                          showSwipeHandle
                        >
                          <DrawerContent className="[--drawer-inset:0px] data-[swipe-axis=y]:[--drawer-content-max-height:calc(100dvh-1rem)]">
                            <DrawerHeader>
                              <DrawerTitle>Scan accessory barcode</DrawerTitle>
                              <DrawerDescription>
                                Scan a saved quantity-item barcode or type it
                                here.
                              </DrawerDescription>
                            </DrawerHeader>
                            <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-4 py-4">
                              {accessoryBarcodeFields}
                            </div>
                            <DrawerFooter>
                              {accessoryBarcodeCancelButton}
                            </DrawerFooter>
                          </DrawerContent>
                        </Drawer>
                      ) : (
                        <Dialog
                          open={accessoryBarcodeOpen}
                          onOpenChange={changeAccessoryBarcodeOpen}
                        >
                          <DialogContent showCloseButton={false}>
                            <DialogHeader>
                              <DialogTitle>Scan accessory barcode</DialogTitle>
                              <DialogDescription>
                                Scan a saved quantity-item barcode or type it
                                here.
                              </DialogDescription>
                            </DialogHeader>
                            {accessoryBarcodeFields}
                            <DialogFooter>
                              {accessoryBarcodeCancelButton}
                            </DialogFooter>
                          </DialogContent>
                        </Dialog>
                      )}
                      {accessoryId && selectedAccessoryPacks.length > 0 ? (
                        <Field>
                          <FieldLabel htmlFor="sell-accessory-unit">
                            Transaction unit
                          </FieldLabel>
                          <AppSelect
                            id="sell-accessory-unit"
                            value={accessoryPackId}
                            onChange={selectAccessoryUnit}
                            placeholder={
                              selectedAccessoryProfile?.base_unit_symbol
                                ? `Stock unit (${selectedAccessoryProfile.base_unit_symbol})`
                                : "Stock unit"
                            }
                            disabled={accessoryAddPending}

                            options={[
                              {
                                value: "",
                                label:
                                  selectedAccessoryProfile?.base_unit_symbol
                                    ? `Stock unit (${selectedAccessoryProfile.base_unit_symbol})`
                                    : "Stock unit",
                              },
                              ...selectedAccessoryPacks.map((pack) => ({
                                value: pack.id,
                                label: `${pack.name} (${pack.symbol}) · ${pack.stock_numerator}/${pack.stock_denominator} ${selectedAccessoryProfile?.base_unit_symbol ?? "stock"}`,
                              })),
                            ]}
                          />
                          {selectedAccessoryPack ? (
                            <FieldDescription>
                              <bdi dir="ltr">
                                1 {selectedAccessoryPack.symbol} ={" "}
                                {selectedAccessoryPack.stock_numerator}/
                                {selectedAccessoryPack.stock_denominator}{" "}
                                {selectedAccessoryProfile?.base_unit_symbol ??
                                  "stock"}
                              </bdi>
                              . Exact stock quantity is checked before adding
                              line.
                              {accessoryConversion ? (
                                <span className="block pt-1">
                                  {
                                    accessoryConversion.transaction_quantity
                                  }{" "}
                                  {selectedAccessoryPack.symbol} →{" "}
                                  {accessoryConversion.stock_quantity}{" "}
                                  {selectedAccessoryProfile?.base_unit_symbol ??
                                    "stock"}
                                </span>
                              ) : null}
                            </FieldDescription>
                          ) : null}
                        </Field>
                      ) : null}
                      <div className="grid gap-4 md:grid-cols-2 md:gap-5">
                        <Field>
                          <FieldLabel htmlFor="acc-qty">
                            Quantity
                            {selectedAccessoryPack
                              ? ` (${selectedAccessoryPack.symbol})`
                              : selectedAccessoryVariant?.base_unit_symbol
                                ? ` (${selectedAccessoryVariant.base_unit_symbol})`
                                : ""}
                          </FieldLabel>
                          <Input
                            id="acc-qty"
                            aria-invalid={Boolean(accessoryQuantityError)}
                            aria-describedby={
                              accessoryQuantityError
                                ? "sell-accessory-quantity-error"
                                : undefined
                            }
                            value={accessoryQty}
                            onChange={(event) => {
                              setAccessoryQty(event.target.value)
                              setAccessoryConversion(null)
                              setAccessoryQuantityError(null)
                              setAccessoryPriceError(null)
                            }}
                            disabled={accessoryAddPending}
                            inputMode="decimal"
                            autoComplete="off"
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="acc-price">
                            Unit price (QAR)
                            {selectedAccessoryPack
                              ? ` per ${selectedAccessoryPack.symbol}`
                              : ""}
                          </FieldLabel>
                          <Input
                            id="acc-price"
                            aria-invalid={Boolean(accessoryPriceError)}
                            aria-describedby={
                              accessoryPriceError
                                ? "sell-accessory-price-error"
                                : undefined
                            }
                            value={accessoryPrice}
                            onChange={(event) => {
                              accessoryPriceEdit.current += 1
                              setAccessoryPrice(event.target.value)
                              setAccessoryPriceError(null)
                            }}
                            disabled={!accessoryId || accessoryAddPending}
                            inputMode="decimal"
                            autoComplete="off"
                            placeholder="0.00"
                          />
                          {accessoryId && !accessoryPricingError ? (
                            <FieldDescription>
                              {selectedAccessoryPack
                                ? "Enter price for selected transaction unit."
                                : accessoryPricingPending
                                  ? "Loading saved price…"
                                  : accessoryPriceSource?.price
                                    ? `${accessoryPriceSource.source_label}: QAR ${accessoryPriceSource.price}`
                                    : accessoryPriceSource
                                      ? "No saved price. Enter the selling price."
                                      : "Loading saved price…"}
                            </FieldDescription>
                          ) : null}
                        </Field>
                      </div>
                    </FieldGroup>
                    <Button
                      size="lg"
                      type="button"
                      className="mt-2 w-full"
                      disabled={
                        accessoryPricingPending ||
                        accessoryAddPending ||
                        Boolean(accessoryPricingError) ||
                        !accessoryPriceSource ||
                        !accessoryPrice.trim()
                      }
                      onClick={() => void addAccessory()}
                    >
                      <HugeiconsIcon icon={Add01Icon} aria-hidden="true" /> Add
                      accessory
                    </Button>
                    <div aria-live="polite">
                      {accessoryQuantityError ? (
                        <p
                          id="sell-accessory-quantity-error"
                          role="alert"
                          className="text-sm text-destructive"
                        >
                          {accessoryQuantityError}
                        </p>
                      ) : null}
                      {accessoryPriceError ? (
                        <p
                          id="sell-accessory-price-error"
                          role="alert"
                          className="text-sm text-destructive"
                        >
                          {accessoryPriceError}
                        </p>
                      ) : null}
                      {accessoryPricingError ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <p
                            id="sell-accessory-pricing-error"
                            role="alert"
                            className="text-sm text-destructive"
                          >
                            {accessoryPricingError}
                          </p>
                          {accessoryId &&
                          !accessoryPackId &&
                          !accessoryAddPending ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                void loadAccessoryPrice(
                                  accessoryId,
                                  partyId,
                                  accessoryPriceEdit.current
                                )
                              }
                            >
                              Retry saved price
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </TabsContent>
                  <TabsContent value="service" variant="form">
                    <FieldGroup density="form">
                      <Field>
                        <FieldLabel htmlFor="sell-svc">Service</FieldLabel>
                        <AppSelect
                          id="sell-svc"
                          value={serviceId}
                          onChange={selectService}
                          placeholder={
                            services.isError
                              ? "Services unavailable"
                              : services.isPending
                                ? "Loading services…"
                                : serviceOptions.length === 0
                                  ? "No services available"
                                  : "Select service"
                          }
                          clearLabel={serviceId ? "Clear service" : undefined}
                          options={serviceOptions}
                          disabled={
                            serviceAddPending ||
                            services.isError ||
                            (services.isSuccess && serviceOptions.length === 0)
                          }
                        />
                        {services.isError ? (
                          <div className="flex items-center gap-2">
                            <FieldDescription role="alert">
                              Could not load services.
                            </FieldDescription>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={retrySellServices}
                            >
                              Retry
                            </Button>
                          </div>
                        ) : null}
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="svc-price">Fee (QAR)</FieldLabel>
                        <Input
                          id="svc-price"
                          aria-invalid={Boolean(servicePriceError)}
                          aria-describedby={
                            servicePriceError
                              ? "sell-service-price-error"
                              : undefined
                          }
                          value={servicePrice}
                          onChange={(event) => {
                            servicePriceEdit.current += 1
                            setServicePrice(event.target.value)
                            setServicePriceError(null)
                          }}
                          disabled={!serviceId || serviceAddPending}
                          inputMode="decimal"
                          autoComplete="off"
                          placeholder="0.00"
                        />
                        {serviceId && !servicePricingError ? (
                          <FieldDescription>
                            {servicePricingPending
                              ? "Loading saved fee…"
                              : servicePriceSource?.price
                                ? `${servicePriceSource.source_label}: QAR ${servicePriceSource.price}`
                                : servicePriceSource
                                  ? "No saved fee. Enter the service fee."
                                  : "Loading saved fee…"}
                          </FieldDescription>
                        ) : null}
                      </Field>
                    </FieldGroup>
                    <Button
                      size="lg"
                      type="button"
                      className="mt-2 w-full"
                      disabled={
                        servicePricingPending ||
                        serviceAddPending ||
                        Boolean(servicePricingError) ||
                        !servicePriceSource ||
                        !servicePrice.trim()
                      }
                      onClick={() => void addService()}
                    >
                      <HugeiconsIcon icon={Add01Icon} aria-hidden="true" /> Add
                      service
                    </Button>
                    <div aria-live="polite">
                      {servicePriceError ? (
                        <p
                          id="sell-service-price-error"
                          role="alert"
                          className="text-sm text-destructive"
                        >
                          {servicePriceError}
                        </p>
                      ) : null}
                      {servicePricingError ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <p
                            id="sell-service-pricing-error"
                            role="alert"
                            className="text-sm text-destructive"
                          >
                            {servicePricingError}
                          </p>
                          {serviceId && !serviceAddPending ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                void loadServicePrice(
                                  serviceId,
                                  partyId,
                                  servicePriceEdit.current
                                )
                              }
                            >
                              Retry saved price
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </TabsContent>
                </Tabs>
              </RecordPanel>
            </section>
          ) : null}
          {identifierScannerOpen ? (
            <IdentifierCameraScanner
              onOpenChange={setIdentifierScannerOpen}
              onScan={acceptScannedIdentifier}
            />
          ) : null}
          <fieldset
            disabled={checkoutPending}
            hidden={checkoutStep === 0 && lines.length === 0}
            className="min-w-0"
          >
            {checkoutStep === 0 ? (
              <section
                aria-labelledby="sale-cart-heading"
                className="flex min-w-0 flex-col gap-4"
              >
                <div className="flex items-center gap-2">
                  <h2
                    id="sale-cart-heading"
                    ref={cartRef}
                    tabIndex={-1}
                    className="font-heading text-lg font-semibold outline-none"
                  >
                    Your cart
                  </h2>
                </div>
                <SellCart
                  lines={lines}
                  lineAmount={lineAmount}
                  onRemove={removeLine}
                  onConfirm={confirmLine}
                  onSaveAccessory={saveAccessoryEdit}
                  onSaveService={saveServiceEdit}
                  onSaveDevice={saveDeviceEdit}
                  locked={checkoutPending || promotionReviewRequired}
                  onEditPendingChange={handleCartEditPending}
                />
              </section>
            ) : null}
            {checkoutStep === 1 ? (
              <section className="flex flex-col gap-5">
                <header className="flex flex-col gap-1">
                  <h2 className="font-heading text-lg font-semibold">Tender</h2>
                  <p className="text-sm text-muted-foreground">
                    Settlements must equal gross minus discount. Card stores
                    terminal reference only, never PAN.
                  </p>
                </header>
                <div className="flex items-center justify-between gap-4 border-b pb-3 text-base font-medium">
                  <span>Amount due</span>
                  {draftNet ? (
                    <MoneyText value={draftNet} />
                  ) : (
                    "Complete the previous step"
                  )}
                </div>

                <PostingDateFields
                  date={transactionDate}
                  idPrefix="sell"
                  pending={checkoutPending}
                />
                <FieldGroup density="form-compact">
                  <Field>
                    <FieldLabel htmlFor="sell-period">Period</FieldLabel>
                    <AppSelect
                      id="sell-period"
                      value={periodId}
                      onChange={setPeriodId}
                      placeholder="Open period"
                      options={openPeriodOptions}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="sell-customer">Customer</FieldLabel>
                    <div className="flex items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <AppSelect
                          id="sell-customer"
                          value={pendingPartyId ?? partyId}
                          onChange={(value) => void changeCustomer(value)}
                          placeholder="Optional unless on account"
                          clearLabel="No customer"
                          options={customerOptions}
                          disabled={pendingPartyId !== null}
                        />
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setQuickCustomerOpen(true)}
                      >
                        Add customer
                      </Button>
                    </div>
                    <FieldDescription>
                      {pendingPartyId !== null
                        ? "Refreshing customer pricing…"
                        : "Changing the customer refreshes non-overridden cart prices. Manual fallbacks must be confirmed."}
                    </FieldDescription>
                    {lines.some((line) => line.price_needs_confirmation) ? (
                      <Alert
                        variant="warning"
                        layout="stacked"
                        className="mt-2"
                      >
                        <AlertTitle>Price needs confirmation</AlertTitle>
                        <AlertDescription>
                          The cart holds a changed or customer-fallback amount.
                          Confirm the retained amount before posting.
                        </AlertDescription>
                        {lines
                          .filter((line) => line.price_needs_confirmation)
                          .map((line) => (
                            <Button
                              key={line.key}
                              type="button"
                              size="sm"
                              variant="outline"
                              className="self-start"
                              onClick={() =>
                                setLines((current) =>
                                  current.map((item) =>
                                    item.key === line.key
                                      ? {
                                          ...item,
                                          price_needs_confirmation: false,
                                        }
                                      : item
                                  )
                                )
                              }
                            >
                              Confirm {line.label} at QAR {line.unit_price}
                            </Button>
                          ))}
                      </Alert>
                    ) : null}
                  </Field>
                  {partyId &&
                  (parties.data ?? []).find((party) => party.id === partyId)
                    ?.has_overdue_receivables ? (
                    <Alert variant="warning">
                      <AlertTitle>Customer has overdue receivables</AlertTitle>
                      <AlertDescription>
                        Warning only. Credit-limit decision is confirmed by
                        server when posting.
                      </AlertDescription>
                    </Alert>
                  ) : null}
                  <Field>
                    <FieldLabel htmlFor="sell-warranty">
                      Warranty policy
                    </FieldLabel>
                    <AppSelect
                      id="sell-warranty"
                      value={warrantyId}
                      onChange={setWarrantyId}
                      placeholder="Shop default terms"
                      options={(warranties.data ?? []).map((policy) => ({
                        value: policy.id,
                        label: policy.name,
                      }))}
                    />
                    <FieldDescription>Snapshot on sale.</FieldDescription>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="discount">Manual discount</FieldLabel>
                    <Input
                      id="discount"
                      value={discount}
                      onChange={(event) => setDiscount(event.target.value)}
                      autoComplete="off"
                    />
                    <FieldDescription>
                      Automatic promotions are selected by server. Manual
                      discounts cannot stack.
                    </FieldDescription>
                  </Field>
                  {canOverridePrice && discount !== "0.00" ? (
                    <Field>
                      <FieldLabel htmlFor="manual-discount-reason">
                        Promotion replacement reason
                      </FieldLabel>
                      <Input
                        id="manual-discount-reason"
                        value={manualDiscountReason}
                        onChange={(event) =>
                          setManualDiscountReason(event.target.value)
                        }
                        maxLength={500}
                        autoComplete="off"
                      />
                      <FieldDescription>
                        Required only when replacing an automatic promotion.
                      </FieldDescription>
                    </Field>
                  ) : null}
                  {hasOnAccount && user?.role === "owner" ? (
                    <Field>
                      <FieldLabel htmlFor="sale-credit-override">
                        Credit override reason
                      </FieldLabel>
                      <Input
                        id="sale-credit-override"
                        value={creditOverrideReason}
                        onChange={(event) =>
                          setCreditOverrideReason(event.target.value)
                        }
                        maxLength={500}
                        autoComplete="off"
                      />
                      <FieldDescription>
                        Leave blank normally. Required only when owner
                        authorizes an over-limit on-account sale.
                      </FieldDescription>
                    </Field>
                  ) : null}
                  <Field>
                    <FieldLabel htmlFor="sale-memo">Memo</FieldLabel>
                    <Input
                      id="sale-memo"
                      value={memo}
                      onChange={(event) => setMemo(event.target.value)}
                      autoComplete="off"
                    />
                  </Field>
                </FieldGroup>
                {openSession ? (
                  <p className="text-sm text-foreground/80">
                    Open till {openSession.id}. Cash lines attach unless you
                    override.
                  </p>
                ) : (
                  <p className="text-sm text-foreground/80">
                    No open cash session. Cash still posts to cash account.
                  </p>
                )}
                {zeroNet ? (
                  <p className="text-sm text-foreground/80">
                    Promotion covers full sale. No payment method or tender is
                    needed.
                  </p>
                ) : (
                  <SettlementFields
                    value={settlement}
                    onChange={setSettlement}
                    allowOnAccount
                    showCashSession
                  />
                )}
              </section>
            ) : null}
            {checkoutStep === 2 ? (
              <section className="flex flex-col gap-5">
                {!attemptedReview ? (
                  <PostingDateNotice date={transactionDate} />
                ) : null}
                {uncertain ? (
                  <Alert variant="warning">
                    <AlertTitle>Sale outcome unknown</AlertTitle>
                    <AlertDescription>
                      The sale may already be posted. Keep this review open and
                      retry the same sale to recover its receipt. Items, payment
                      and the retry key stay locked until the server confirms
                      the saved document.
                    </AlertDescription>
                  </Alert>
                ) : null}
                <PostingReview
                  items={
                    attemptedReview ?? [
                      {
                        label: "Transaction date",
                        value: transactionDate.reviewDate,
                      },
                      {
                        label: "Recorded time",
                        value: "Actual server time when posted",
                      },
                      {
                        label: "Customer",
                        value:
                          customerOptions.find(
                            (customer) => customer.value === partyId
                          )?.label ?? "Walk-in customer",
                      },
                      {
                        label: "Lines",
                        value:
                          lines.length === 0
                            ? "Empty cart"
                            : `${lines.length} line${lines.length === 1 ? "" : "s"}`,
                      },
                      ...lines
                        .filter(
                          (
                            line
                          ): line is Extract<CartLine, { kind: "accessory" }> =>
                            line.kind === "accessory" &&
                            Boolean(line.conversion)
                        )
                        .map((line) => ({
                          label: `Conversion · ${line.label}`,
                          value: `${line.conversion!.transaction_quantity} ${line.transaction_unit_symbol} → ${line.conversion!.stock_quantity} ${line.base_unit_symbol ?? "stock"}`,
                        })),
                      {
                        label: "Draft gross",
                        value: draftGross ? (
                          <MoneyText value={draftGross} />
                        ) : (
                          "—"
                        ),
                      },
                      {
                        label: "Draft net",
                        value: draftNet ? <MoneyText value={draftNet} /> : "—",
                      },
                      {
                        label: "Tender",
                        value: tenderTotal ? (
                          <MoneyText value={tenderTotal} />
                        ) : (
                          "invalid"
                        ),
                      },
                      {
                        label: "Tender match",
                        value:
                          draftNet &&
                          tenderTotal &&
                          moneyEqual(draftNet, tenderTotal) ? (
                            <Badge variant="secondary">Match</Badge>
                          ) : (
                            <Badge variant="outline">Must match</Badge>
                          ),
                      },
                      {
                        label: "Server truth",
                        value:
                          "Posted document total governs stock and ledger.",
                      },
                    ]
                  }
                  warning={
                    !attemptedReview && !canPost ? (
                      <p className="text-sm text-muted-foreground">
                        {!periodId
                          ? "Open period required before post. "
                          : null}
                        {lines.length === 0
                          ? "Add at least one line before post. "
                          : null}
                        {draftNet &&
                        tenderTotal &&
                        !moneyEqual(draftNet, tenderTotal)
                          ? "Tender must match draft net. "
                          : null}
                        {hasOnAccount && !partyId
                          ? "Customer required for on-account sale."
                          : null}
                      </p>
                    ) : undefined
                  }
                />
                {!uncertain &&
                !promotionReviewRequired &&
                saleMutation.error ? (
                  <ErrorAlert error={saleMutation.error} />
                ) : null}
                <p className="text-xs text-muted-foreground">
                  Idempotency {idempotencyKey}. Retry keeps this key until
                  success.
                </p>
              </section>
            ) : null}
          </fieldset>
        </div>
      </FormSheet>
      <AlertDialog open={discardOpen} onOpenChange={setDiscardOpen}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Discard this sale draft?</AlertDialogTitle>
            <AlertDialogDescription>
              Clear the items, customer and payment details. Nothing has been
              posted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              disabled={checkoutPending}
              onClick={() => {
                setDiscardOpen(false)
                if (dispatchPending.current || attemptedCommand.current) return
                onStartAnother()
              }}
            >
              Discard draft
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

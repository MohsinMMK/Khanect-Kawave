import { useRetainedPostingGuard } from "@/components/command-palette/retained-posting-guard"
import { useDefaultPeriod } from "@/lib/use-default-period"
import { useTransactionDate } from "@/lib/use-transaction-date"
import type { TransactionDateInput } from "@/lib/transaction-date"
import { useIsMobile } from "@/hooks/use-mobile"
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Delete02Icon,
  KeyboardIcon,
  PauseIcon,
  PrinterIcon,
  ShoppingCart01Icon,
} from "@hugeicons/core-free-icons"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "@/lib/toast"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert } from "@/components/query-state"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Toggle } from "@/components/ui/toggle"
import {
  fetchCashSessions,
  fetchSellCustomers,
  fetchSalesChannels,
  fetchOpenPeriods,
  fetchServices,
  fetchVariantUnitProfiles,
  fetchSellVariants,
  fetchWarrantyPolicies,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { ApiRequestError } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import {
  addMoney,
  moneyEqual,
  moneyPositive,
  subMoney,
  zeroMoney,
} from "@/lib/money"
import { keys } from "@/lib/query-keys"
import { useShop } from "@/lib/business-type"
import { settingsQueryOptions } from "@/lib/settings-query"
import { STALE } from "@/lib/query-policy"
import { can } from "@/lib/permissions"
import { isBooksRole } from "@/lib/roles"
import {
  buildSettlements,
  EMPTY_SETTLEMENT,
  settlementsDraftTotal,
  type SettlementDraft,
} from "@/lib/settlement"
import type { DocumentView, SalesChannel, SellService } from "@/lib/types"
import { type CartLine } from "./sell-cart"
import {
  itemLeftSell,
  EMPTY_BARCODE_MESSAGE,
  repriceLinesForCustomer,
} from "./sale-item-lookup"
import { type ScaleLabelUnit } from "./scale-label-scan"
import { useAccessoryDraft, type ScaleLabelDraft } from "./use-accessory-draft"
import { useServiceDraft } from "./use-service-draft"
import { useAddonsPanel } from "./use-addons-panel"
import {
  SellDiscardDialog,
  SellResumeDialog,
  SellShortcutsDialog,
} from "./sell-dialogs"
import { useSalePosting } from "./use-sale-posting"
import { promotionPreviewQueryRoot } from "./use-sale-totals"
import {
  buildSaleCommand,
  parseSaleGuests,
  saleService,
  isCreditLimitRejection,
  isStalePromotionPreview,
  saleCanPost,
  saleChargesInput,
  saleReviewItems,
  type SaleDraftLink,
} from "./sale-lines"
import {
  effectiveSaleChannel,
  offeredSaleChannels,
  resumesOnAccount,
  saleChannelSwitch,
} from "./sale-channel"
import { SellBarcodeScanField, SellPageScanField } from "./sell-scan-fields"
import { useDefaultSaleTill } from "./use-default-sale-till"
import { SaleLoadingBody } from "./sale-sheet-parts"
import { SellPageSurface } from "./sell-page-surface"
import { useAskMoreActions } from "./use-ask-more-action"
import { filterCatalog } from "./sell-catalog"
import { useCartBeside } from "./use-cart-beside"
import { SellSalePanes } from "./sell-sale-panes"
import {
  pastDateSaleBlock,
  salePaymentDraft,
  saleSentReasons,
  type SaleAppliedPayment,
} from "./sale-payments"
import { useSaleShortcuts } from "./use-sale-shortcuts"
import { fetchPosHeldCart, fetchSaleKitchenTickets } from "@/lib/api"
import { sessionRuntime } from "@/lib/session-runtime"
import { heldCartContent, resumeHeldCart } from "./held-cart-content"
import type { SellOrderLink } from "./sell-page-slot"
import { tableTitle } from "./kitchen-note"
import {
  kitchenTicketChanges,
  printKitchenTicket,
  printKitchenTickets,
} from "./kitchen-ticket"
import { useHeldCart, heldCartConflict } from "./use-held-cart"
import { useHeldCartPages } from "./use-held-cart-pages"
import { type SaleEntry, type SaleEntryKind } from "./sale-entry"
import { useSaleDetails } from "./use-sale-details"
import { useSaleOrder } from "./use-sale-order"
import { useSalePayment } from "./use-sale-payment"
import { useScanDraft } from "./use-scan-draft"
import type { SellHold } from "./sale-hold"
import { SellCartBar } from "./sell-cart-bar"
import { SellSaleAlerts } from "./sell-sale-alerts"
import { useSellItemTab } from "./use-sell-item-tab"
import { useSellBrowse } from "./use-sell-browse"
import { useSellCards } from "./use-sell-cards"
import { useSaleChoices } from "./use-sale-choices"
import { useSaleAmounts } from "./use-sale-amounts"
import { useMoreDetails } from "./use-more-details"
import { SellCartPane } from "./sell-cart-pane"
import { SellCheckout } from "./sell-checkout"
import { SellOrderOptions } from "./sell-order-options"
import type { SellOrderTitle } from "./sell-cart-header"
import { cartHeaderSubtitle, cartHeaderTitle } from "./sell-cart-title"
import { checkoutFirstStage } from "./checkout-steps"
import { useCheckoutStage } from "./use-checkout-stage"
import { SellItemForms } from "./sell-item-forms"
import { SellItemsPane } from "./sell-items-pane"
import { useCartLineFacts } from "./use-cart-line-facts"
import { useSaleLineEdits } from "./use-sale-line-edits"
import { useSaleItemEntry } from "./use-sale-item-entry"
import { useQuickKeys } from "./use-quick-keys"
import { useSellAddonPanels } from "./use-sell-addon-panels"
import { SellHeldList } from "./sell-held-list"
import {
  saleBlockedReason,
  salePaymentReviewItems,
} from "./sale-payment-review"

export function SellWorkspace({
  open,
  onStartAnother,
  onCompleted,
  initialReplacementFor,
  exchangeReturn,
  customerRequest,
  orderRequest,
  onStartTable,
  onGuardChange,
  onCartChange,
  onCheckoutChange,
}: {
  /** Whether the Sell page shows; the draft is kept while it does not. */
  open: boolean
  onStartAnother: () => void
  onCompleted: () => void
  initialReplacementFor?: string
  /** The saved return this exchange sale follows. */
  exchangeReturn?: string
  /** A customer chosen before the cart, e.g. New sale from a customer. */
  customerRequest?: { id: number; partyId: string }
  /** An open order, or a table to start one at, chosen on the Tables page. */
  orderRequest?: { id: number; link: SellOrderLink }
  /** Clears the sale and starts an order at this table. */
  onStartTable?: (table: string) => void
  onGuardChange?: (guarded: boolean) => void
  /** Whether the cart holds anything, for a page that would close the sale. */
  onCartChange?: (filled: boolean) => void
  /** Whether the checkout fills the page, so the side menu can fold. */
  onCheckoutChange?: (shown: boolean) => void
}) {
  const { user } = useAuth()
  // Changing a saved price follows the per-person permission; supplier
  // history, and every held sale in a shop without tables, stay with the books roles.
  const canOverridePrice = useMemo(() => can(user, "price_override"), [user])
  // A waiter takes the order; a cashier takes the payment.
  const canComplete = can(user, "sales_document_issue")
  const booksRole = Boolean(user && isBooksRole(user.role))
  const queryClient = useQueryClient()
  const [discardOpen, setDiscardOpen] = useState(false)
  const [postedSale, setPostedSale] = useState<DocumentView | null>(null)
  const itemEntryRef = useRef<HTMLFieldSetElement | null>(null)
  const saleRegionRef = useRef<HTMLDivElement>(null)
  // The sale's panes, measured so the cart sits beside the items when wide.
  const [saleRegion, setSaleRegion] = useState<HTMLDivElement | null>(null)
  const attachSaleRegion = useCallback((region: HTMLDivElement | null) => {
    saleRegionRef.current = region
    setSaleRegion(region)
  }, [])
  const wide = useCartBeside(saleRegion)
  // The header's Cart toggle (owner direction, 4 Dec 2026). Until the seller
  // uses it the cart is open beside the items when there is room and closed
  // on a narrow screen; their choice holds for the rest of the sale.
  const [cartOpen, setCartOpen] = useState<boolean | null>(null)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [shortcutFocus, setShortcutFocus] = useState<string | null>(null)
  const salePayment = useSalePayment()
  const {
    paymentMethod,
    setPaymentMethod,
    nextPaymentAmount,
    setNextPaymentAmount,
    cashReceived,
    setCashReceived,
    appliedPayments,
    setAppliedPayments,
    appliedPaymentSequence,
  } = salePayment
  const [cartEditPending, setCartEditPending] = useState(false)
  const handleCartEditPending = useCallback(
    (pending: boolean) => setCartEditPending(pending),
    []
  )
  // 0 is the cart; 1 is the checkout, which asks one question at a time.
  const [checkoutStep, setCheckoutStep] = useState(0)
  const checkout = useCheckoutStage()
  const [discountOpen, setDiscountOpen] = useState(false)
  const inCheckout = checkoutStep === 1 || Boolean(postedSale)
  const cartShown = cartOpen ?? wide
  // A narrow screen's open cart gets its own band: Items, then "Cart"
  // (owner direction, 11 Dec 2026).
  const cartBand = !wide && cartShown && !inCheckout
  // The narrow cart's two buttons replace each other: the one that comes
  // takes the keyboard from the one that left.
  const cartSwitch = useRef<HTMLButtonElement>(null)
  const switchPressed = useRef(false)
  useEffect(() => {
    if (switchPressed.current && document.activeElement === document.body)
      cartSwitch.current?.focus({ preventScroll: true })
    switchPressed.current = false
  }, [cartBand])
  const switchCart = (next: boolean) => {
    switchPressed.current = true
    setCartOpen(next)
  }
  const previousSheetView = useRef("cart")
  // The form staff opened to enter an item by hand, or null when the page
  // shows its section (keys, cards, or a form when the shop has neither).
  const [entry, setEntry] = useState<SaleEntry | null>(null)
  const features = useShop().features
  const saleOrder = useSaleOrder(features)
  const {
    tableService,
    orderType,
    setOrderType,
    tableLabel,
    setTableLabel,
    guests,
    setGuests,
    serviceChargeRemoved,
    setServiceChargeRemoved,
    tip,
    setTip,
    setKitchenSent,
    invalidNotes,
  } = saleOrder
  const itemTab = useSellItemTab({
    features,
    entry,
    setEntry,
  })
  const { variants, catalogView, changeCatalogView, pageBody, shownItemTab } =
    itemTab
  const [addedItemMessage, setAddedItemMessage] = useState("")
  const periods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
  })
  const parties = useQuery({
    queryKey: keys.sellCustomers,
    queryFn: fetchSellCustomers,
  })
  const canEditCatalog = can(user, "catalog_write")
  const browse = useSellBrowse({
    catalogView,
    changeCatalogView,
    pageBody,
    shownItemTab,
    variants,
    canEditCatalog,
  })
  const { search, itemTitles } = browse
  // Archiving a product takes its items out of the till's list, so a scan or
  // typed IMEI of one is refused. The list may predate a new item: a miss
  // reads it again before refusing.
  async function scannedItemLeftSell(variantId: string): Promise<boolean> {
    if (variants.data?.some((variant) => variant.id === variantId)) return false
    try {
      const fresh = await queryClient.fetchQuery({
        queryKey: keys.sellVariants,
        queryFn: fetchSellVariants,
        staleTime: 0,
      })
      return itemLeftSell(fresh, variantId)
    } catch {
      return false
    }
  }
  /** A scanned item's unit precision, read fresh enough for a scale label. */
  async function scannedItemUnit(
    variantId: string
  ): Promise<ScaleLabelUnit | null> {
    const profiles = await queryClient.fetchQuery({
      queryKey: keys.catalogUnitProfiles,
      queryFn: fetchVariantUnitProfiles,
    })
    const profile = profiles.find((entry) => entry.variant_id === variantId)
    if (!profile?.stock_precision_class) return null
    return {
      precision: profile.stock_precision_class,
      name: profile.base_unit_name,
      symbol: profile.base_unit_symbol,
    }
  }
  /**
   * What the last scale label filled in: its item, quantity and, for a price
   * label, the price. Cleared once another item is chosen or the draft ends.
   */
  const scaleLabelDraft = useRef<ScaleLabelDraft | null>(null)
  const unitProfiles = useQuery({
    queryKey: keys.catalogUnitProfiles,
    queryFn: fetchVariantUnitProfiles,
    enabled: shownItemTab === "accessory",
  })
  const services = useQuery<SellService[]>({
    queryKey: keys.sellServices,
    queryFn: fetchServices,
  })
  const cash = useQuery({
    queryKey: keys.sellCash,
    queryFn: fetchCashSessions,
    staleTime: STALE.reference,
  })
  useEffect(() => {
    if (!open || checkoutStep !== 1) return
    void queryClient
      .fetchQuery({
        queryKey: keys.sellCash,
        queryFn: fetchCashSessions,
        staleTime: STALE.reference,
      })
      .catch((error: unknown) => {
        console.error("Could not refresh tills for sale payment", error)
      })
  }, [open, checkoutStep, queryClient])
  const settings = useQuery(settingsQueryOptions())
  const isPhone = useIsMobile()
  const askActions = useAskMoreActions(isPhone)

  const [periodId, setPeriodId] = useState("")
  const [reviewPeriodLabel, setReviewPeriodLabel] = useState<string>()
  const [partyId, setPartyId] = useState("")
  // Delivery channel (0125): the cashier's pick; what the sale carries is
  // derived (effectiveSaleChannel), so a stale pick never posts.
  const [channelChoice, setChannelChoice] = useState("")
  const salesChannels = useQuery({
    queryKey: keys.salesChannels,
    queryFn: fetchSalesChannels,
    enabled: open && tableService && features.delivery,
  })
  const saleChannel = effectiveSaleChannel({
    choiceId: channelChoice,
    orderType,
    partyId,
    channels: salesChannels.data,
  })
  const channelsOffered = offeredSaleChannels(salesChannels.data)
  const [promotionReviewRequired, setPromotionReviewRequired] = useState(false)
  const [pendingPartyId, setPendingPartyId] = useState<string | null>(null)
  const customerChangeSequence = useRef(0)
  const saleDetails = useSaleDetails()
  const {
    warrantyId,
    setWarrantyId,
    discount,
    setDiscount,
    manualDiscountReason,
    setManualDiscountReason,
    memo,
    setMemo,
    creditOverrideReason,
    setCreditOverrideReason,
    setCreditReasonRequested,
  } = saleDetails
  const scanDraft = useScanDraft()
  const {
    setLookup,
    barcodeScan,
    setBarcodeScan,
    barcodeCameraOpen,
    setBarcodeCameraOpen,
    barcodeScanError,
    setBarcodeScanError,
    pageScanError,
    setPageScanError,
    pageCameraOpen,
    setPageCameraOpen,
    barcodeScanPending,
    deviceAddPending,
  } = scanDraft
  const accessoryDraft = useAccessoryDraft({
    partyId,
    canOverridePrice,
    scaleLabelDraft,
    focusQuantity: () => focusItemEntryField("acc-qty"),
  })
  const {
    accessoryId,
    accessoryPackId,
    accessoryAddPending,
    clearAccessoryDraft,
  } = accessoryDraft
  const serviceDraft = useServiceDraft(partyId)
  const { serviceAddPending, clearServiceDraft } = serviceDraft
  const [lines, setLines] = useState<CartLine[]>([])
  const cartFilled = lines.length > 0
  const warranties = useQuery({
    queryKey: keys.warranties,
    queryFn: fetchWarrantyPolicies,
    // Review, and the cart's device lines.
    enabled:
      open &&
      features.warranties &&
      (checkoutStep >= 1 || lines.some((line) => line.kind === "device")),
  })
  useEffect(() => onCartChange?.(cartFilled), [cartFilled, onCartChange])
  const checkoutShown = open && inCheckout
  useEffect(() => {
    onCheckoutChange?.(checkoutShown)
    return () => onCheckoutChange?.(false)
  }, [checkoutShown, onCheckoutChange])
  const cards = useSellCards({
    variants,
    lines,
  })
  const { variantImages, addonItems } = cards
  const addonsPanel = useAddonsPanel()
  const { addons, addonsRef, showAddons } = addonsPanel
  // The committed cart, read after an await so a slow add never works from
  // the cart as it was when the add started.
  const committedLines = useRef<CartLine[]>(lines)
  useLayoutEffect(() => {
    committedLines.current = lines
  }, [lines])
  const [settlement, setSettlement] =
    useState<SettlementDraft>(EMPTY_SETTLEMENT)
  const selectAutomaticTill = useCallback(
    (cashSessionId: string) => {
      setSettlement((current) => ({
        ...current,
        cash_session_id: cashSessionId,
      }))
    },
    [setSettlement]
  )
  const [idempotencyKey] = useState(() => newIdempotencyKey("si"))
  const [lookupError, setLookupError] = useState<string | null>(null)
  const transactionDate = useTransactionDate(periodId, {
    workflow: "sale",
    variantIds: lines.flatMap((line) =>
      line.kind === "accessory" ? [line.variant_id] : []
    ),
    unsupportedReason: initialReplacementFor
      ? "Replacement sales can only use today’s date."
      : pastDateSaleBlock({
          warrantiesOn: features.warranties,
          hasDevice: lines.some((line) => line.kind === "device"),
          warrantyId,
          settlement,
        }),
  })

  const choices = useSaleChoices({
    periods,
    periodId,
    parties,
    variants,
    itemTitles,
    unitProfiles,
    accessoryId,
    accessoryPackId,
    services,
    cash,
  })
  const {
    openPeriodOptions,
    periodUnavailable,
    customerOptions,
    openSessions,
    openSession,
  } = choices

  /** Moves focus to an item entry field once the field has rendered. */
  function focusItemEntryField(id: "acc-qty" | "device-price") {
    window.requestAnimationFrame(() =>
      itemEntryRef.current?.querySelector<HTMLInputElement>(`#${id}`)?.focus()
    )
  }

  function invalidateUnaddedItemDrafts() {
    clearAccessoryDraft()
    clearServiceDraft()
    // An open add-on panel was priced for the sale as it was; a waiting form
    // hears a cancel.
    showAddons(null)
  }

  // An item being added is priced for the customer the sale has now.
  const customerMustWait =
    cartEditPending ||
    deviceAddPending ||
    barcodeScanPending ||
    accessoryAddPending ||
    serviceAddPending

  /** Resolves to whether the sale now has this customer. */
  async function changeCustomer(nextPartyId: string): Promise<boolean> {
    if (customerMustWait) {
      toast.error("Wait for the cart change to save before changing customer")
      return false
    }
    const sequence = customerChangeSequence.current + 1
    customerChangeSequence.current = sequence
    setPendingPartyId(nextPartyId)
    invalidateUnaddedItemDrafts()
    if (!lines.length) {
      setPartyId(nextPartyId)
      setPendingPartyId(null)
      return true
    }
    try {
      const repriced = await repriceLinesForCustomer(lines, nextPartyId)
      if (customerChangeSequence.current !== sequence) return false
      setPartyId(nextPartyId)
      setLines(repriced)
      setPendingPartyId(null)
      return true
    } catch (error) {
      if (customerChangeSequence.current !== sequence) return false
      setPendingPartyId(null)
      toast.error(
        error instanceof ApiRequestError
          ? error.message
          : "Could not refresh customer pricing"
      )
      return false
    }
  }

  /** Picks (or leaves) a delivery channel; an app sells to its customer on account. */
  function switchChannel(next: SalesChannel | null) {
    const change = saleChannelSwitch({
      from: saleChannel,
      to: next,
      partyId,
      paymentMethod,
    })
    setChannelChoice(next?.id ?? "")
    if (change.partyId !== undefined && change.partyId !== partyId)
      void changeCustomer(change.partyId)
    if (change.onAccount !== undefined) {
      setPaymentMethod(change.onAccount ? "on_account" : "cash")
      setNextPaymentAmount(null)
      setCashReceived("")
    }
  }

  const appliedCustomerRequest = useRef<number | null>(null)
  const applyCustomerRequest = useEffectEvent((nextPartyId: string) => {
    if (nextPartyId !== partyId) void changeCustomer(nextPartyId)
  })
  useEffect(() => {
    // Sell to waits its turn, then applies by itself.
    if (!customerRequest || customerMustWait) return
    if (appliedCustomerRequest.current === customerRequest.id) return
    appliedCustomerRequest.current = customerRequest.id
    applyCustomerRequest(customerRequest.partyId)
  }, [customerRequest, customerMustWait])

  const amounts = useSaleAmounts({
    lines,
    partyId,
    discount,
    canOverridePrice,
    settings,
    tableService,
    orderType,
    serviceChargeRemoved,
    tip,
  })
  const {
    draftGross,
    cartSettled,
    promotionPreview,
    shopServiceChargePercent,
    chargeAmounts,
    draftNet,
    discountError,
    discountReasonShown,
  } = amounts

  const heldGuard = useRef(false)
  const postingGuard = useRef(false)
  const held = useHeldCart((guarded) => {
    heldGuard.current = guarded
    onGuardChange?.(guarded || postingGuard.current)
  })
  const [heldListOpen, setHeldListOpen] = useState(false)
  const [resumeRequest, setResumeRequest] = useState<string | null>(null)
  const [tableRequest, setTableRequest] = useState<string | null>(null)
  const [resumePending, setResumePending] = useState(false)
  const [resumedTillNeedsSelection, setResumedTillNeedsSelection] =
    useState(false)
  const [savedTillUnavailable, setSavedTillUnavailable] = useState(false)
  const resumeInFlight = useRef(false)
  const [resumeError, setResumeError] = useState<unknown>(null)
  const [heldPostingConflict, setHeldPostingConflict] = useState(false)
  const heldPages = useHeldCartPages(open)
  const heldCount = heldPages.data?.pages.reduce(
    (count, page) => count + (page.items?.length ?? 0),
    0
  )
  // Tables taken by other open dine-in orders, for the Table chips; the
  // order on the till does not count. Same rule as Home's open tables.
  const openTableOrders = useMemo(() => {
    const taken = new Map<string, number | null>()
    for (const page of heldPages.data?.pages ?? [])
      for (const order of page.items ?? []) {
        if (order.status !== "open" || !order.table_label) continue
        if (order.order_type && order.order_type !== "dine_in") continue
        if (order.id === held.active?.id) continue
        const table = order.table_label.toLowerCase()
        if (!taken.has(table) || taken.get(table) === null)
          taken.set(table, order.order_number)
      }
    return taken
  }, [heldPages.data, held.active?.id])
  const salePosting = useSalePosting({
    onGuardChange: (guarded) => {
      postingGuard.current = guarded
      onGuardChange?.(guarded || heldGuard.current)
    },
    onRejected: (error) => {
      if (heldCartConflict(error)) setHeldPostingConflict(true)
      if (isCreditLimitRejection(error)) setCreditReasonRequested(true)
      void transactionDate.refresh()
      if (isStalePromotionPreview(error)) {
        setPromotionReviewRequired(true)
        setCheckoutStep(1)
        void queryClient.invalidateQueries({
          queryKey: promotionPreviewQueryRoot(),
        })
      }
    },
    onPosted: (document) => {
      transactionDate.reset()
      void transactionDate.refresh()
      setPostedSale(document)
      onCompleted()
      // The Sale complete page says it; someone on another page is told.
      if (!open) toast.success(`Invoice ${document.doc_number} saved.`)
      // Table service: the sale sent the kitchen what it did not have yet
      // (0121). A failed read only skips the print; the kitchen screen has it.
      if (tableService)
        void fetchSaleKitchenTickets(document.id)
          .then((tickets) => {
            if (!tickets.length) return
            void queryClient.invalidateQueries({ queryKey: keys.kitchen })
            return printKitchenTickets(tickets)
          })
          .catch(() => undefined)
    },
  })
  useRetainedPostingGuard(() => salePosting.isRetained() || heldGuard.current)
  const uncertain = salePosting.uncertain
  const attemptedReview = salePosting.attemptedReview

  const {
    focusOpenedEntry,
    addOnEnter,
    scanBarcode,
    addDevice,
    addAccessory,
    addService,
  } = useSaleItemEntry({
    scanDraft,
    accessoryDraft,
    serviceDraft,
    choices,
    itemEntryRef,
    variants,
    services,
    itemTitles,
    lines,
    setLines,
    committedLines,
    customerChangeSequence,
    cartEditPending,
    partyId,
    canOverridePrice,
    scaleLabelDraft,
    scannedItemLeftSell,
    scannedItemUnit,
    setEntry,
    setAddedItemMessage,
    setLookupError,
    showAddons,
  })
  const acceptScannedIdentifier = useCallback(
    (identifier: string) => {
      setLookup(identifier)
      setLookupError(null)
    },
    [setLookup, setLookupError]
  )
  const lineEdits = useSaleLineEdits({
    lines,
    setLines,
    itemEntryRef,
    invalidNotes,
    partyId,
    canOverridePrice,
    committedLines,
    customerChangeSequence,
    itemsById: cards.itemsById,
    itemTitles,
  })
  const activeOrderId = held.active?.id ?? null
  // The open orders refresh on their own, so the kitchen's word is current.
  const activeOrder = useMemo(
    () =>
      heldPages.data?.pages
        .flatMap((page) => page.items ?? [])
        .find((order) => order.id === activeOrderId),
    [heldPages.data, activeOrderId]
  )
  const { facts, staySummary } = useCartLineFacts({
    lines,
    itemsById: cards.itemsById,
    variants: variants.data,
    kitchenSent: saleOrder.kitchenSent,
    kitchenStatus: activeOrder?.kitchen_status ?? null,
    rooms: features.rooms,
    orderId: activeOrderId,
  })
  const warrantyOptions = useMemo(
    () =>
      (warranties.data ?? []).map((policy) => ({
        value: policy.id,
        label: policy.name,
      })),
    [warranties.data]
  )
  const applyOrderRequest = useEffectEvent((link: SellOrderLink) => {
    setHeldListOpen(false)
    if ("order" in link) {
      // The order is already on screen, with anything typed since.
      if (link.order !== held.active?.id) requestResume(link.order)
      return
    }
    if (lines.length || held.active) {
      setTableRequest(link.table)
      return
    }
    setOrderType("dine_in")
    setTableLabel(link.table)
  })
  const appliedOrderRequest = useRef<number | null>(null)
  useEffect(() => {
    if (!orderRequest || appliedOrderRequest.current === orderRequest.id) return
    appliedOrderRequest.current = orderRequest.id
    applyOrderRequest(orderRequest.link)
  }, [orderRequest])
  // Anything saving or changing the cart; a quick key tap waits for it.
  const cartBusy =
    held.pending ||
    held.uncertain ||
    resumePending ||
    salePosting.isPending ||
    uncertain ||
    pendingPartyId !== null ||
    deviceAddPending ||
    accessoryAddPending ||
    serviceAddPending ||
    cartEditPending

  const quickKeys = useQuickKeys({
    accessoryDraft,
    serviceDraft,
    variants,
    services,
    itemTitles,
    committedLines,
    setLines,
    customerChangeSequence,
    partyId,
    setEntry,
    setAddedItemMessage,
    cartBusy,
    removeLine: lineEdits.removeLine,
    scannedItemUnit,
    showAddons,
  })
  const { quickKeysBusy, setQuickKeyError } = quickKeys
  // Taps still being priced hold checkout, so Hold, Send to kitchen, Continue
  // and cart edits never act on a cart missing a tapped item.
  const checkoutPending = cartBusy || quickKeysBusy > 0
  const addonPanels = useSellAddonPanels({
    cards,
    addonsPanel,
    quickKeys,
    variants,
    itemTitles,
    lines,
    committedLines,
    setLines,
    setAddedItemMessage,
    cartBusy,
    checkoutPending,
  })
  /**
   * Opens a form to enter an item by hand, or with null closes it so the
   * page shows its section again. The cart is never touched.
   */
  function openEntry(kind: SaleEntryKind | null) {
    if (addonsRef.current) showAddons(null)
    setEntry(kind ? { kind } : null)
    setAddedItemMessage("")
    setQuickKeyError(null)
  }

  /**
   * Posts the sale with the payment, period label and held-sale link fixed
   * when Complete sale was pressed; state set since then is not read yet.
   */
  function submitSale(fixed: {
    tender: SettlementDraft
    periodLabel: string | undefined
    heldCartLink: SaleDraftLink | null
  }) {
    salePosting.submit(() => {
      if (!canPost) {
        toast.error(
          "Choose an accounting period, add items, make the payment match the total, and pick a customer for an on-account sale"
        )
        return null
      }
      const withSession: SettlementDraft = {
        ...fixed.tender,
        cash_session_id: fixed.tender.cash_session_id || openSession?.id || "",
      }
      const settlements = buildSettlements(withSession, true)
      let preparedDate: TransactionDateInput
      try {
        preparedDate = transactionDate.prepare()
      } catch (error) {
        toast.error(
          error instanceof Error
            ? error.message
            : "Could not prepare the sale date"
        )
        return null
      }
      const reasons = saleSentReasons({
        manualDiscountReason,
        manualReasonNeeded: discountReasonShown,
        creditOverrideReason,
        onAccount: fixed.tender.on_account,
        canGiveCreditReason: user?.role === "owner",
      })
      const command = buildSaleCommand({
        transactionDate: preparedDate,
        idempotencyKey,
        periodId,
        partyId,
        memo,
        discount,
        warrantyPolicyId: warrantyId,
        promotionPreviewToken: promotionPreview.data?.token ?? null,
        manualDiscountReason: reasons.manualDiscountReason,
        creditOverrideReason: reasons.creditOverrideReason,
        lines,
        settlements,
        heldCartLink: fixed.heldCartLink,
        // Order facts (0120) go only while table service is on; the server
        // gives the order number when the sale posts.
        service: tableService
          ? saleService(orderType, tableLabel, guests, saleChannel?.id)
          : null,
        charges: saleChargesInput(chargeAmounts),
      })
      const review = saleReviewItems(command, {
        reviewDate: transactionDate.reviewDate,
        periodLabel: fixed.periodLabel,
        customerLabel: customerOptions.find(
          (customer) => customer.value === command.party_id
        )?.label,
        lines,
        draftGross: draftGross!,
        draftNet: draftNet!,
        tenderTotal: tenderTotal!,
        serviceCharge: chargeAmounts?.serviceCharge,
        serviceChargePercent: shopServiceChargePercent,
        tip: chargeAmounts?.tip,
        includePaymentDetails: false,
      }).map((item) => ({
        label: item.label,
        value: item.money ? <MoneyText value={item.value} /> : item.value,
      }))
      return { command, review: [...review, ...paymentReviewItems] }
    })
  }

  const { markTouched: markTillTouched } = useDefaultSaleTill({
    sessions: cash.data,
    value: settlement.cash_session_id,
    onChange: selectAutomaticTill,
    locked:
      !open ||
      checkoutPending ||
      resumedTillNeedsSelection ||
      !cash.isSuccess ||
      cash.isFetching,
  })
  const { markTouched: markPeriodTouched, reset: resetPeriodChoice } =
    useDefaultPeriod({
      periods: periods.data,
      effectiveDate: transactionDate.state.effectiveDate,
      value: periodId,
      onChange: setPeriodId,
      locked: checkoutPending || !open,
    })
  const moreDetails = useMoreDetails({
    periods,
    periodId,
    periodUnavailable,
    openPeriodOptions,
    transactionDate,
    checkoutStep,
    memo,
  })
  const loading =
    periods.isPending ||
    parties.isPending ||
    variants.isPending ||
    services.isPending ||
    cash.isPending ||
    settings.isPending

  const paymentDraft = salePaymentDraft({
    draftNet,
    settlement,
    nextPaymentAmount,
    paymentMethod,
    cashReceived,
    checkoutStep,
  })
  const {
    remainingBalance,
    nextAmount,
    nextSettlement,
    pendingPayment,
    paymentForReview,
    postingSettlement,
  } = paymentDraft
  const tenderTotal = settlementsDraftTotal(postingSettlement, true)
  const cartReady = Boolean(lines.length > 0 && draftGross)
  // Nothing is left to pay: a discount covers it, or the payments do.
  const settled = remainingBalance !== null && !moneyPositive(remainingBalance)

  // Each of the checkout's questions, and its result, takes focus as it
  // comes; so does the sale when Back returns to it.
  const sheetView = postedSale
    ? "posted"
    : checkoutStep === 1
      ? settled && checkout.stage !== "customer"
        ? "settled"
        : checkout.stage
      : "cart"
  useEffect(() => {
    if (!open || previousSheetView.current === sheetView) return
    previousSheetView.current = sheetView
    const frame = window.requestAnimationFrame(() => {
      const page = document.querySelector<HTMLElement>(
        '[data-slot="sell-page"]'
      )
      const heading =
        page?.querySelector<HTMLElement>('[data-slot="checkout-question"]') ??
        page?.querySelector<HTMLElement>('[data-slot="workspace-title"]')
      heading?.focus({ preventScroll: true })
      page?.scrollIntoView?.({ block: "start" })
      if (page) page.scrollTop = 0
    })
    return () => window.cancelAnimationFrame(frame)
  }, [open, sheetView])
  const hasOnAccount = Boolean(postingSettlement.on_account.trim())
  const cashTillNeedsSelection =
    Boolean(postingSettlement.cash.trim()) && resumedTillNeedsSelection
  const cashTillSelectionMissing =
    cashTillNeedsSelection &&
    !openSessions.some((session) => session.id === settlement.cash_session_id)
  const canPost =
    canComplete &&
    !discountError &&
    !periodUnavailable &&
    (!postingSettlement.cash.trim() || !cash.isFetching) &&
    !heldPostingConflict &&
    !held.reloadRequired &&
    !cashTillSelectionMissing &&
    (checkoutStep !== 1 || paymentForReview !== null) &&
    saleCanPost({
      transactionDateCanPost: transactionDate.canPost,
      periodId,
      lines,
      draftNet,
      cartSettled,
      promotionToken: promotionPreview.data?.token,
      promotionPending: promotionPreview.isPending,
      promotionError: promotionPreview.isError,
      promotionReviewRequired,
      settlement: postingSettlement,
      tenderTotal,
      partyId,
      pendingPartyId,
    })

  const changeDue = appliedPayments.reduce(
    (total, payment) => addMoney(total, payment.change ?? zeroMoney()),
    zeroMoney()
  )
  const reviewBlockedReason = saleBlockedReason({
    discountError: Boolean(discountError),
    checkoutPending,
    canPost,
    periodId,
    periodUnavailable,
    dateCanPost: transactionDate.canPost,
    refreshingTills: Boolean(postingSettlement.cash.trim()) && cash.isFetching,
    cashTillSelectionMissing,
    hasOnAccount,
    partyId,
    paymentReady: paymentForReview !== null,
    paymentMethod,
    terminalReference: settlement.terminal_reference,
    stillToPay: !settled,
    checkingTotal: promotionPreview.isPending || !cartSettled,
  })
  const selectedTill = cash.data?.find(
    (session) => session.id === settlement.cash_session_id
  )
  const paymentReviewItems = salePaymentReviewItems({
    appliedPayments,
    pendingPayment,
    selectedTill,
    settlement,
  })

  function applyNextPayment() {
    if (!pendingPayment || !nextSettlement) return
    const payment: SaleAppliedPayment = {
      id: ++appliedPaymentSequence.current,
      ...pendingPayment,
    }
    setAppliedPayments((current) => [...current, payment])
    setSettlement(nextSettlement)
    setNextPaymentAmount(null)
    setCashReceived("")
  }

  function removePayment(payment: SaleAppliedPayment) {
    const amount = subMoney(
      settlement[payment.method] || zeroMoney(),
      payment.amount
    )
    setSettlement({
      ...settlement,
      [payment.method]: moneyEqual(amount, zeroMoney()) ? "" : amount,
    })
    setAppliedPayments((current) =>
      current.filter((entry) => entry.id !== payment.id)
    )
    setNextPaymentAmount(null)
    setCashReceived("")
  }

  /**
   * One explicit Complete sale: adds the typed payment, fixes the period,
   * saves a resumed held sale with that payment, then posts. An unconfirmed
   * attempt is resent unchanged.
   */
  async function completeSale() {
    if (salePosting.isRetained()) {
      salePosting.submit(() => null)
      return
    }
    if (!canPost || checkoutPending || !paymentForReview) return
    const tender = paymentForReview
    markPeriodTouched()
    const periodLabel =
      openPeriodOptions.find((period) => period.value === periodId)?.label ??
      reviewPeriodLabel
    setReviewPeriodLabel(periodLabel)
    let heldCartLink: SaleDraftLink | null = held.active
      ? { id: held.active.id, version: held.active.version }
      : null
    if (held.active) {
      const saved = await held.save(currentHeldContent(tender))
      if (!saved) return
      heldCartLink = { id: saved.id, version: saved.version }
    }
    applyNextPayment()
    setSettlement(tender)
    setNextPaymentAmount(null)
    setCashReceived("")
    submitSale({ tender, periodLabel, heldCartLink })
  }
  function startCheckout() {
    if (checkoutStep === 1) return
    checkout.enter(
      checkoutFirstStage({
        customerChosen: Boolean(pendingPartyId ?? partyId),
        tableService,
      })
    )
    setCheckoutStep(1)
  }
  function leaveQuestion() {
    // With nothing left to pay, the amount stands in for the payment.
    const shown =
      settled && checkout.stage !== "customer" ? "payment" : checkout.stage
    const before = checkout.before(shown)
    if (before) checkout.goTo(before)
    else setCheckoutStep(0)
  }
  function openDiscount() {
    setDiscountOpen(true)
    setShortcutFocus("discount")
  }
  useEffect(() => {
    if (!shortcutFocus || checkoutStep !== 1 || !open) return
    const frame = window.requestAnimationFrame(() => {
      const field = document.getElementById(shortcutFocus)
      field?.focus({ preventScroll: true })
      field?.scrollIntoView?.({ block: "nearest" })
      setShortcutFocus(null)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [shortcutFocus, checkoutStep, open])
  useSaleShortcuts({
    region: saleRegionRef,
    enabled: open && !loading && !postedSale && !checkoutPending,
    onPay: () => {
      if (canComplete && cartReady) startCheckout()
    },
    onComplete: () => {
      const ready =
        checkoutStep === 1 &&
        checkout.stage !== "customer" &&
        (settled || checkout.stage === "amount")
      if (ready && canPost) void completeSale()
    },
    onCustomer: () => {
      if (!canComplete || !cartReady) return
      startCheckout()
      checkout.goTo("customer")
      setShortcutFocus("sell-customer")
    },
    onDiscount: () => {
      if (!canComplete || !cartReady) return
      startCheckout()
      openDiscount()
    },
    onHold: () => {
      if (!heldListOpen && lines.length) void holdSale()
    },
    onHelp: () => setShortcutsOpen(true),
  })

  useEffect(() => {
    if (!open || loading || checkoutStep !== 0 || postedSale) return
    const frame = window.requestAnimationFrame(() => {
      itemEntryRef.current
        ?.querySelector<HTMLElement>(
          // The page body's first field, not the section or form choice.
          '[data-sell-body] input:not(:disabled), [data-sell-body] [role="combobox"]:not([aria-disabled="true"])'
        )
        ?.focus({ preventScroll: true })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [open, loading, checkoutStep, postedSale])

  function statusPanel(content: ReactNode) {
    return (
      <SellPageSurface
        open={open}
        title="New sale"
        icon={ShoppingCart01Icon}
        pending={checkoutPending}
      >
        {content}
      </SellPageSurface>
    )
  }

  if (loading && !attemptedReview && !postedSale)
    return statusPanel(<SaleLoadingBody label="Loading new sale" />)
  const loadError =
    periods.error ||
    parties.error ||
    variants.error ||
    services.error ||
    cash.error ||
    settings.error
  if (loadError && !attemptedReview && !postedSale) {
    return statusPanel(
      <ErrorAlert
        error={loadError}
        title="Sale details unavailable"
        recovery="Sale details could not load. Try again; your draft is kept."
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

  const tablesLocked = held.pending || resumePending
  // The sale is on its way out, so its items cannot be changed.
  const itemsLocked = inCheckout

  function currentHeldContent(
    tender: SettlementDraft = settlement,
    includeNext = false
  ) {
    return heldCartContent({
      lines,
      partyId,
      memo,
      discount,
      manualDiscountReason,
      warrantyId,
      settlement: tender,
      // Only a payment the seller is looking at on Amount; a question not
      // yet answered saves nothing, so a resumed sale asks it again.
      ...(includeNext &&
      checkoutStep === 1 &&
      checkout.stage === "amount" &&
      !settled
        ? { plannedMethod: paymentMethod, plannedAmount: nextAmount }
        : {}),
      orderType,
      tableLabel,
      guests: orderType === "dine_in" ? parseSaleGuests(guests) : null,
      channelId: saleChannel?.id,
      serviceChargeOff: serviceChargeRemoved,
      tip,
    })
  }
  function heldActionsLocked() {
    return (
      salePosting.isRetained() ||
      held.isRetained() ||
      resumeInFlight.current ||
      checkoutPending
    )
  }
  async function holdSale() {
    if (
      salePosting.isRetained() ||
      resumeInFlight.current ||
      held.pending ||
      (!held.uncertain && checkoutPending) ||
      !lines.length ||
      held.reloadRequired
    )
      return
    if (
      tableService &&
      lines.some((line) => invalidNotes.current.has(line.key))
    ) {
      toast.error("A kitchen note was not saved", {
        description:
          "Leave card numbers out of kitchen notes, then send again.",
      })
      return
    }
    const saved = await held.save(currentHeldContent(settlement, true), {
      sendToKitchen: tableService,
    })
    if (!saved) return
    if (tableService) {
      const tickets = saved.kitchen_tickets ?? []
      const changes = tickets.reduce(
        (count, ticket) => count + ticket.lines.length,
        0
      )
      const table = tableLabel.trim()
      const order = saved.order_number ? `#${saved.order_number}` : ""
      const name = [order, tableTitle(table)].filter(Boolean).join(" · ")
      toast.success(changes ? "Sent to kitchen" : "Order saved", {
        description: changes
          ? `${name || "This order"}: ${changes} ${changes === 1 ? "change" : "changes"} printed.`
          : "Nothing new for the kitchen.",
      })
      onStartAnother()
      void printKitchenTickets(tickets)
      return
    }
    toast.success("Sale held", {
      action: {
        label: "New sale",
        onClick: () => document.getElementById("imei-lookup")?.focus(),
      },
    })
    onStartAnother()
  }
  async function loadHeldSale(id: string) {
    if (heldActionsLocked()) return
    const epoch = sessionRuntime.getSnapshot().epoch
    resumeInFlight.current = true
    heldGuard.current = true
    onGuardChange?.(true)
    setResumePending(true)
    setResumeError(null)
    try {
      const cart = await fetchPosHeldCart(id)
      if (cart.status !== "open")
        throw new Error(
          cart.status === "consumed"
            ? `This held sale was already completed${cart.consumed_document_number ? ` as ${cart.consumed_document_number}` : ""}. Reload held sales.`
            : "This held sale was discarded. Reload held sales."
        )
      const restored = await resumeHeldCart(cart, queryClient)
      // An app order resumes On account; the channels are read only when the
      // cart has one, and a failed read leaves the restored method.
      const resumedChannels =
        cart.content.channel_id && tableService && features.delivery
          ? await queryClient
              .fetchQuery({
                queryKey: keys.salesChannels,
                queryFn: fetchSalesChannels,
              })
              .catch(() => undefined)
          : undefined
      if (sessionRuntime.getSnapshot().epoch !== epoch) return
      customerChangeSequence.current += 1
      invalidateUnaddedItemDrafts()
      setLines(restored.lines)
      markTillTouched()
      setSettlement(restored.settlement)
      setPaymentMethod(
        resumesOnAccount({
          channelId: cart.content.channel_id ?? "",
          orderType: cart.content.order_type ?? "",
          partyId: cart.content.party_id ?? "",
          channels: resumedChannels,
          tendered: Boolean(cart.content.tender_intent?.length),
        })
          ? "on_account"
          : restored.nextMethod
      )
      setResumedTillNeedsSelection(restored.tillNeedsSelection)
      setSavedTillUnavailable(restored.savedTillUnavailable)
      setAppliedPayments(restored.payments)
      appliedPaymentSequence.current = restored.payments.length
      setPartyId(cart.content.party_id ?? "")
      setDiscount(cart.content.discount_amount ?? zeroMoney())
      setManualDiscountReason(cart.content.manual_discount_reason ?? "")
      setWarrantyId(cart.content.warranty_policy_id ?? "")
      setMemo(cart.content.memo ?? "")
      setOrderType(cart.content.order_type ?? "")
      setChannelChoice(cart.content.channel_id ?? "")
      setTableLabel(cart.content.table_label ?? "")
      setGuests(cart.content.guests ? String(cart.content.guests) : "")
      setServiceChargeRemoved(cart.content.service_charge_off === true)
      setTip(cart.content.tip ?? "")
      setKitchenSent(restored.lines)
      setCreditOverrideReason("")
      setCreditReasonRequested(false)
      setCashReceived("")
      setNextPaymentAmount(null)
      setPeriodId("")
      setReviewPeriodLabel(undefined)
      resetPeriodChoice()
      transactionDate.reset()
      setPromotionReviewRequired(false)
      setHeldPostingConflict(false)
      held.adopt(cart)
      setHeldListOpen(false)
      setCheckoutStep(0)
      toast.success("Held sale resumed", {
        description: "Review items and payment before completing the sale.",
      })
    } catch (error) {
      if (sessionRuntime.getSnapshot().epoch === epoch) {
        setResumeError(error)
        // The list says what went wrong and offers the other orders.
        setHeldListOpen(true)
      }
    } finally {
      resumeInFlight.current = false
      if (sessionRuntime.getSnapshot().epoch === epoch) {
        setResumePending(false)
        heldGuard.current = held.isRetained()
        onGuardChange?.(postingGuard.current || heldGuard.current)
      }
    }
  }
  function requestResume(id: string) {
    if (heldActionsLocked()) return
    if (lines.length) setResumeRequest(id)
    else void loadHeldSale(id)
  }
  function retryAccessoryVariants() {
    void variants.refetch()
  }

  function retrySellServices() {
    void services.refetch()
  }

  /**
   * A code scanned above the keys or cards: a device's IMEI or serial is
   * added at its saved price, else a barcode opens its item's form. A code
   * that is refused opens the form it belongs to, with the reason there.
   * The field's search is cleared, so the cards show again.
   */
  async function scanOnPage(scanned: string) {
    const code = scanned.trim()
    setPageScanError(null)
    if (!code) {
      setPageScanError(EMPTY_BARCODE_MESSAGE)
      return
    }
    const clear = () => search.type("")
    if (features.device_identity) {
      const device = await addDevice(code)
      if (device === "added") {
        clear()
        return
      }
      if (device === "refused") {
        clear()
        setEntry({ kind: "device" })
        setLookup(code)
        focusOpenedEntry("imei-lookup")
        return
      }
      setLookupError(null)
    }
    clear()
    if (!(await scanBarcode(code))) {
      setEntry({ kind: "accessory" })
      setBarcodeScan(code)
      focusOpenedEntry("sell-barcode-scan")
    }
  }

  /**
   * Whether Enter in the search field is a scan: the text is an item's own
   * barcode or SKU, or no card matches it (an IMEI, a serial). Text that
   * finds cards only searches, so a typed name never opens a form.
   */
  function readsAsCode(text: string): boolean {
    const all = variants.data ?? []
    if (all.some((variant) => variant.barcode === text || variant.sku === text))
      return true
    // The whole catalog, not the open section or its filters: a name
    // sold in another section is still a name, not a code.
    return filterCatalog(all, { q: text }).length === 0
  }

  const pageScanPending = deviceAddPending || barcodeScanPending
  const pageScanField = (
    <SellPageScanField
      deviceIdentity={features.device_identity}
      isPhone={isPhone}
      value={search.value}
      onFocus={search.onFocus}
      onBlur={search.onBlur}
      onChange={(event) => {
        search.onChange(event)
        setPageScanError(null)
      }}
      error={pageScanError}
      pending={pageScanPending}
      readsAsCode={readsAsCode}
      onScan={(text) => void scanOnPage(text)}
      cameraOpen={pageCameraOpen}
      onCameraOpenChange={setPageCameraOpen}
    />
  )

  // Scan to fill: a scanner, the camera or a typed code and Enter finds the
  // accessory in place, with no dialog over the sale sheet.
  const accessoryBarcodeField = (
    <SellBarcodeScanField
      deviceIdentity={features.device_identity}
      value={barcodeScan}
      onValueChange={(value) => {
        setBarcodeScan(value)
        setBarcodeScanError(null)
      }}
      error={barcodeScanError}
      scanPending={barcodeScanPending}
      addPending={accessoryAddPending}
      onSubmit={() => void scanBarcode()}
      onCameraScan={(code) => {
        setBarcodeScan(code.trim())
        void scanBarcode(code)
      }}
      cameraOpen={barcodeCameraOpen}
      onCameraOpenChange={setBarcodeCameraOpen}
    />
  )

  const resumeConfirmation = (
    <SellResumeDialog
      open={resumeRequest !== null || tableRequest !== null}
      table={tableRequest}
      onCancel={() => {
        setResumeRequest(null)
        setTableRequest(null)
      }}
      pending={checkoutPending}
      onReplace={() => {
        const id = resumeRequest
        setResumeRequest(null)
        setTableRequest(null)
        if (tableRequest) onStartTable?.(tableRequest)
        if (id) void loadHeldSale(id)
      }}
    />
  )
  if (heldListOpen)
    return (
      <>
        <SellPageSurface
          open={open}
          title={tableService ? "Open orders" : "Held sales"}
          icon={PauseIcon}
          pending={checkoutPending}
          actions={
            <Button
              variant="outline"
              size="sm"
              disabled={checkoutPending}
              onClick={() => setHeldListOpen(false)}
            >
              Back to sale
            </Button>
          }
        >
          <SellHeldList
            resumeError={resumeError}
            resumePending={resumePending}
            onReload={() => {
              setResumeError(null)
              void heldPages.refetch()
            }}
            everyones={booksRole || tableService}
            tables={tableService}
            locked={checkoutPending}
            isLocked={heldActionsLocked}
            onResume={requestResume}
            active={held.active}
            onActiveDiscarded={onStartAnother}
          />
        </SellPageSurface>
        {resumeConfirmation}
      </>
    )
  // A customer no longer in the list still shows as one.
  const customerName =
    customerOptions.find((customer) => customer.value === partyId)?.label ??
    (partyId ? "Customer" : undefined)
  const changeCustomerNow = (next: string) => void changeCustomer(next)
  const titleParts = {
    tableService,
    orderType,
    tableLabel,
    channelName: saleChannel?.name,
    customerName,
  }
  const orderTitle: SellOrderTitle = {
    title: cartHeaderTitle(titleParts),
    subtitle:
      staySummary ??
      cartHeaderSubtitle({
        ...titleParts,
        guests: saleOrder.guests,
        orderNumber: held.active?.order_number ?? null,
        itemCount: lines.length,
        titleIsCustomer: !tableService,
      }),
    options: (
      <SellOrderOptions
        saleOrder={saleOrder}
        tablesLocked={tablesLocked}
        channelsOffered={channelsOffered}
        saleChannel={saleChannel}
        switchChannel={switchChannel}
        openTableOrders={openTableOrders}
        onTablesOpen={() => void heldPages.refetch()}
        partyId={partyId}
        pendingPartyId={pendingPartyId}
        onChangeCustomer={changeCustomerNow}
        parties={parties.data ?? []}
        canAddCustomer={can(user, "party_write")}
        checkoutPending={checkoutPending}
      />
    ),
    optionsDisabled: checkoutPending || (tableService && tablesLocked),
  }
  const hold: SellHold = {
    held,
    resumePending,
    salePosting,
    checkoutPending,
    tableService,
    onHold: () => void holdSale(),
  }
  const saleAlerts = (
    <SellSaleAlerts
      promotionReviewRequired={promotionReviewRequired}
      promotionRefreshing={promotionPreview.isFetching}
      promotionReady={Boolean(promotionPreview.data?.token)}
      onReviewPromotion={() => setPromotionReviewRequired(false)}
      initialReplacementFor={initialReplacementFor}
      exchangeReturn={exchangeReturn}
      saleTotal={lines.length && !postedSale ? draftNet : null}
      held={held}
      heldPostingConflict={heldPostingConflict}
      resumeError={resumeError}
      resumedReview={Boolean(held.active && checkoutStep === 1 && !postedSale)}
      checkoutPending={checkoutPending}
      onReload={requestResume}
    />
  )
  const reprintTicket = () =>
    void printKitchenTicket({
      changes: kitchenTicketChanges([], saleOrder.kitchenSent),
      tableLabel,
      orderType,
      title: "Kitchen · reprint",
      customerName,
    })
  const dialogs = (
    <>
      <SellShortcutsDialog
        open={shortcutsOpen}
        onOpenChange={setShortcutsOpen}
        tableService={tableService}
        canComplete={canComplete}
      />
      <SellDiscardDialog
        open={discardOpen}
        onOpenChange={setDiscardOpen}
        pending={checkoutPending}
        onDiscard={() => {
          setDiscardOpen(false)
          if (
            salePosting.isRetained() ||
            held.isRetained() ||
            resumeInFlight.current
          )
            return
          onStartAnother()
        }}
      />
    </>
  )
  if (inCheckout)
    return (
      <>
        {resumeConfirmation}
        <SellCheckout
          open={open}
          frameRef={attachSaleRegion}
          stage={checkout.stage}
          settled={settled}
          onStage={checkout.goTo}
          onBack={leaveQuestion}
          actions={[
            ...(saleOrder.kitchenSent.length
              ? [
                  {
                    label: "Reprint ticket",
                    icon: PrinterIcon,
                    onSelect: reprintTicket,
                  },
                ]
              : []),
            {
              label: "Keyboard shortcuts",
              icon: KeyboardIcon,
              onSelect: () => setShortcutsOpen(true),
            },
            {
              label: "Discard",
              icon: Delete02Icon,
              destructive: true,
              disabled: checkoutPending,
              onSelect: () => setDiscardOpen(true),
            },
          ]}
          alerts={saleAlerts}
          bill={{
            orderTitle,
            lines,
            facts,
            images: variantImages,
            amounts,
            saleOrder,
            saleDetails,
            canOverridePrice,
            discountOpen,
            onOpenDiscount: openDiscount,
            customerId: partyId,
            customerName,
            warrantyOptions:
              features.warranties && warrantyOptions.length
                ? warrantyOptions
                : null,
            moreDetails,
            transactionDate,
            periodId,
            periodUnavailable,
            onPeriodChange: (value) => {
              markPeriodTouched()
              setReviewPeriodLabel(undefined)
              setPeriodId(value)
            },
            openPeriodOptions,
            reviewPeriodLabel,
            appliedPayments,
            pending: checkoutPending,
          }}
          hold={hold}
          salePosting={salePosting}
          postingErrorShown={!promotionReviewRequired && !heldPostingConflict}
          salePayment={salePayment}
          paymentDraft={paymentDraft}
          settlement={settlement}
          onSettlementChange={(next) => {
            if (next.cash_session_id !== settlement.cash_session_id)
              markTillTouched()
            setSettlement(next)
          }}
          hasOnAccount={hasOnAccount}
          sessions={cash.data ?? []}
          savedTillMissing={savedTillUnavailable && cashTillSelectionMissing}
          requireTillSelection={
            resumedTillNeedsSelection && Boolean(postingSettlement.cash.trim())
          }
          onRemovePayment={removePayment}
          onAddPayment={applyNextPayment}
          onComplete={() => void completeSale()}
          canPost={canPost}
          blockedReason={reviewBlockedReason}
          confirmLine={lineEdits.confirmLine}
          onCustomer={changeCustomer}
          pendingPartyId={pendingPartyId}
          parties={parties.data ?? []}
          canAddCustomer={can(user, "party_write")}
          creditReason={
            user?.role === "owner" &&
            (saleDetails.creditReasonRequested || creditOverrideReason.trim())
              ? {
                  value: creditOverrideReason,
                  onChange: saleDetails.setCreditOverrideReason,
                }
              : null
          }
          postedSale={postedSale}
          changeDue={changeDue}
          onStartAnother={onStartAnother}
        />
        {dialogs}
      </>
    )
  return (
    <>
      {resumeConfirmation}
      <SellPageSurface
        open={open}
        title={cartBand ? "Cart" : "New sale"}
        label="New sale"
        onItems={cartBand ? () => switchCart(false) : undefined}
        itemsRef={cartSwitch}
        icon={ShoppingCart01Icon}
        moreActions={[
          ...askActions,
          {
            label: "Keyboard shortcuts",
            icon: KeyboardIcon,
            onSelect: () => setShortcutsOpen(true),
          },
        ]}
        actions={
          <>
            {/* Waiting held sales stay in sight for the cashier. */}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={
                checkoutPending ||
                held.pending ||
                held.uncertain ||
                resumePending
              }
              onClick={() => setHeldListOpen(true)}
            >
              {tableService ? "Orders" : "Held"}
              {heldCount !== undefined
                ? ` (${heldCount}${heldPages.hasNextPage ? "+" : ""})`
                : ""}
            </Button>
            {/* Opens and closes the cart. */}
            <Toggle
              ref={cartSwitch}
              variant="outline"
              size="sm"
              pressed={cartShown}
              onPressedChange={switchCart}
              aria-label={`Cart ${lines.length} ${lines.length === 1 ? "item" : "items"}`}
            >
              {/* A phone drops the icon, so "New sale" reads in full. */}
              <HugeiconsIcon
                icon={ShoppingCart01Icon}
                data-icon="inline-start"
                className="max-md:hidden"
              />
              {/* The space makes the visible text "Cart 0", part of
                  the spoken name, as the gap alone does not. */}
              Cart <Badge variant="secondary">{lines.length}</Badge>
            </Toggle>
          </>
        }
        body="fill"
        pending={checkoutPending}
      >
        <SellSalePanes
          frameRef={attachSaleRegion}
          wide={wide}
          cartShown={cartShown}
          itemsKey={JSON.stringify(catalogView)}
          top={saleAlerts}
          items={
            <SellItemsPane
              itemTab={itemTab}
              browse={browse}
              cards={cards}
              addonsPanel={addonsPanel}
              scanDraft={scanDraft}
              itemsLocked={itemsLocked}
              wide={wide}
              cartShown={cartShown}
              itemEntryRef={itemEntryRef}
              entry={entry}
              pageScanField={pageScanField}
              addedItemMessage={addedItemMessage}
              canEditCatalog={canEditCatalog}
              quickKeys={quickKeys}
              addonPanels={addonPanels}
              acceptScannedIdentifier={acceptScannedIdentifier}
              shown
              disabled={
                held.pending ||
                held.uncertain ||
                resumePending ||
                // Cart prices are changing to the new customer's.
                pendingPartyId !== null
              }
              onOpenEntry={openEntry}
              deviceIdentity={features.device_identity}
              taxApplied={settings.data?.tax_applied}
              warrantiesOn={features.warranties}
              forms={
                <SellItemForms
                  itemTab={itemTab}
                  choices={choices}
                  scanDraft={scanDraft}
                  accessoryDraft={accessoryDraft}
                  serviceDraft={serviceDraft}
                  services={services}
                  lines={lines}
                  partyId={partyId}
                  cartEditPending={cartEditPending}
                  lookupError={lookupError}
                  setLookupError={setLookupError}
                  deviceIdentity={features.device_identity}
                  canViewSuppliers={booksRole}
                  barcodeField={accessoryBarcodeField}
                  onShowAllDevices={() => setEntry({ kind: "device" })}
                  onDevicePicked={() => {
                    setAddedItemMessage("")
                    // The price is the next thing to fill.
                    focusItemEntryField("device-price")
                  }}
                  onEnterKey={(event, form) =>
                    addOnEnter(
                      event,
                      form === "accessory" ? addAccessory : addService
                    )
                  }
                  onAddDevice={() => void addDevice()}
                  onAddAccessory={() => void addAccessory()}
                  onAddService={() => void addService()}
                  onRetryItems={retryAccessoryVariants}
                  onRetryServices={retrySellServices}
                />
              }
            />
          }
          cart={
            <SellCartPane
              saleOrder={saleOrder}
              orderTitle={orderTitle}
              customerName={customerName}
              onDiscard={() => setDiscardOpen(true)}
              checkoutPending={checkoutPending}
              cartEditPending={cartEditPending}
              onCartEditPending={handleCartEditPending}
              lines={lines}
              promotionReviewRequired={promotionReviewRequired}
              lineEdits={lineEdits}
              facts={facts}
              warranty={
                warrantyOptions.length
                  ? {
                      value: warrantyId,
                      options: warrantyOptions,
                      onChange: setWarrantyId,
                    }
                  : undefined
              }
              variantImages={variantImages}
              addonItems={addonItems}
              addons={addons}
              addonPanels={addonPanels}
              onItems={cartBand ? () => switchCart(false) : undefined}
            />
          }
          cartBar={
            <SellCartBar
              hasLines={lines.length > 0}
              draftGross={draftGross}
              cartReady={cartReady}
              hold={hold}
              canComplete={canComplete}
              onContinue={startCheckout}
            />
          }
        />
      </SellPageSurface>
      {dialogs}
    </>
  )
}

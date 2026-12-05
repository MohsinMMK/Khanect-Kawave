import { useRetainedPostingGuard } from "@/components/command-palette/retained-posting-guard"
import { defaultPeriodId, useDefaultPeriod } from "@/lib/use-default-period"
import {
  PostingDateFields,
  PostingDateNotice,
} from "@/components/posting-date-fields"
import { useTransactionDate } from "@/lib/use-transaction-date"
import type { TransactionDateInput } from "@/lib/transaction-date"
import { cn } from "@/lib/utils"
import { useSellView } from "@/lib/appearance-context"
import { RecordPanel } from "@/components/ui/record-panel"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  InputGroup,
  InputGroupInput,
  InputGroupAddon,
  InputGroupButton,
} from "@/components/ui/input-group"
import { DatabaseBar } from "@/components/ui/database"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useIsMobile } from "@/hooks/use-mobile"
import { useT } from "@/lib/i18n/i18n"
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type KeyboardEvent,
} from "react"
import { flushSync } from "react-dom"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  Add01Icon,
  ArrowDown01Icon,
  ArrowLeft01Icon,
  BarcodeScanIcon,
  Camera01Icon,
  CheckmarkCircle02Icon,
  CircleQuestionMarkIcon,
  Invoice01Icon,
  KeyboardIcon,
  Motorbike01Icon,
  PauseIcon,
  Restaurant01Icon,
  ShoppingBag01Icon,
  ShoppingCart01Icon,
} from "@hugeicons/core-free-icons"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { toast } from "@/lib/toast"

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
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { RecordAddFooter } from "@/components/record-add-sheet"
import { RecordFieldRow, RecordFieldSection } from "@/components/record-profile"
import { AmountFigure, MoneyText } from "@/components/money-text"
import { SectionTitle } from "@/components/workspace-heading"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { PostingReview } from "@/components/posting-review"
import { ErrorAlert } from "@/components/query-state"
import { Badge } from "@/components/ui/badge"
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Toggle } from "@/components/ui/toggle"
import { Spinner } from "@/components/ui/spinner"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  fetchCashSessions,
  fetchOptionGroups,
  fetchParties,
  fetchSalesChannels,
  fetchOpenPeriods,
  fetchPosQuickKeys,
  fetchServices,
  fetchVariantUnitProfiles,
  fetchSellVariants,
  fetchWarrantyPolicies,
  resolvePrice,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { ApiRequestError } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import { UNCERTAIN_OUTCOME_MESSAGE } from "@/lib/plain-messages"
import {
  readKeyboardWedgeConfig,
  shouldSubmitKeyboardWedge,
} from "@/lib/keyboard-wedge"
import {
  moneyAtLeast,
  addMoney,
  formatMoney,
  moneyEqual,
  moneyPositive,
  multiplyMoneyByQuantity,
  parseStaffMoney,
  subMoney,
  zeroMoney,
} from "@/lib/money"
import { keys } from "@/lib/query-keys"
import { settingsQueryOptions, useShopCapabilities } from "@/lib/settings-query"
import { shopCurrency } from "@/lib/shop-location"
import { STALE } from "@/lib/query-policy"
import { can } from "@/lib/permissions"
import { isBooksRole } from "@/lib/roles"
import {
  buildSettlements,
  EMPTY_SETTLEMENT,
  settlementsDraftTotal,
  type SettlementDraft,
} from "@/lib/settlement"
import type {
  DocumentView,
  OptionGroup,
  OrderType,
  Party,
  PosQuickKey,
  ResolvedPrice,
  SalesChannel,
  SellCustomer,
  SellService,
  SellVariant,
} from "@/lib/types"

import { SellCart, type CartLine, type ConversionPreview } from "./sell-cart"
import {
  addonDraft,
  addonsComplete,
  addonsRequired,
  chosenOptions,
  lineOptionsKey,
  optionsKey,
  optionsTotal,
  productOptionGroups,
  withChangedOptions,
  withOptionsPrice,
  type AddonDraft,
  type CartLineOption,
} from "./item-options"
import { SellAddonPanel } from "./sell-addon-panel"
import { SellQuickKeys } from "./sell-quick-keys"
import { SellTablePicker } from "./sell-table-picker"
import {
  accessoryLineAtPrice,
  ARCHIVED_PRODUCT_ITEM_MESSAGE,
  cartDeviceIds,
  resolveLinePrice,
  deviceCartLine,
  deviceLookupCode,
  editAccessoryLine,
  editPricedLine,
  itemLeftSell,
  itemSoldOut,
  SOLD_OUT_ITEM_MESSAGE,
  EMPTY_BARCODE_MESSAGE,
  EMPTY_IDENTIFIER_MESSAGE,
  lookupSellableDevice,
  lookupVariantByBarcode,
  PACK_PRICE_DENIED_MESSAGE,
  planAccessoryRepeat,
  CART_CHANGED_DURING_ADD_MESSAGE,
  prepareAccessoryLine,
  repeatedServiceMessage,
  prepareServiceLine,
  repriceLinesForCustomer,
  serviceLineAtPrice,
  validateAccessoryDraft,
  validateServiceDraft,
} from "./sale-item-lookup"
import {
  quantityWithPriceLabel,
  readScaleLabelScan,
  type ScaleLabelUnit,
} from "./scale-label-scan"
import { useSalePosting } from "./use-sale-posting"
import { promotionPreviewQueryRoot, useSaleTotals } from "./use-sale-totals"
import {
  buildSaleCommand,
  MAX_SALE_GUESTS,
  parseSaleGuests,
  saleService,
  clearResolvedRepeats,
  isCreditLimitRejection,
  isStalePromotionPreview,
  lineAmount,
  saleCanPost,
  plainPercent,
  saleChargeAmounts,
  saleChargesInput,
  saleReviewItems,
  transactionUnitPriceSource,
  type SaleDraftLink,
} from "./sale-lines"
import {
  effectiveSaleChannel,
  offeredSaleChannels,
  resumesOnAccount,
  saleChannelSwitch,
} from "./sale-channel"
import { IdentifierCameraScanner } from "./identifier-camera-scanner"
import {
  SaleAccessoryFinder,
  type AccessoryChoice,
} from "./sale-accessory-finder"
import { SaleDeviceFinder } from "./sale-device-finder"
import { DeviceSalePreview } from "./device-sale-preview"
import { CustomerCombobox } from "@/features/parties/customer-combobox"
import { variantTitle } from "@/features/sales-documents/use-item-lookup"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import { CountStepper, QuantityStepper } from "@/components/quantity-stepper"
import { SegmentedChoice } from "@/components/segmented-choice"
import { SaleCustomerBalance } from "./sale-customer-balance"
import { SaleChargeFields } from "./sale-charge-fields"
import { SaleSplitBill } from "./sale-split-bill"
import { SalePaymentFields } from "./sale-payment-fields"
import { useDefaultSaleTill } from "./use-default-sale-till"
import { SaleLoadingBody } from "./sale-sheet-parts"
import { SellPageSurface } from "./sell-page-surface"
import { useSellCatalogView } from "./sell-page-slot"
import {
  ALL_SECTION,
  productCounts,
  catalogSectionName,
  filterCatalog,
  KEYS_SECTION,
  NO_SECTION,
  quickKeyCardId,
  sectionItems,
  SERVICES_SECTION,
  sizeLabel,
  type SellProduct,
} from "./sell-catalog"
import { SellSizePicker } from "./sell-item-card"
import {
  SellCatalogBrands,
  SellCatalogTools,
  SellViewMenu,
} from "./sell-catalog-filters"
import { useAddressField } from "./use-address-field"
import { useSellSections } from "./sell-section-order"
import { SellEmptySection, SellSectionTabs } from "./sell-section-tabs"
import { useCartBeside } from "./use-cart-beside"
import { SellItemsPin, SellSalePanes } from "./sell-sale-panes"
import { SellCatalogGrid } from "./sell-catalog-grid"
import {
  applySalePayment,
  manualDiscountReasonNeeded,
  manualDiscountReplacementError,
  remainingSaleBalance,
  saleCashChange,
  saleDiscountError,
  salePaymentLabels,
  salePromotionRunning,
  saleSentReasons,
  saleTillLabel,
  type SalePaymentMethod,
  type SaleAppliedPayment,
} from "./sale-payments"
import { useSaleShortcuts } from "./use-sale-shortcuts"
import { fetchPosHeldCart, fetchSaleKitchenTickets } from "@/lib/api"
import { sessionRuntime } from "@/lib/session-runtime"
import { orderServiceText } from "@/features/documents/invoice-labels"
import { heldCartContent, resumeHeldCart } from "./held-cart-content"
import { tableTitle } from "./kitchen-note"
import {
  kitchenTicketChanges,
  printKitchenTickets,
  ORDER_TYPE_LABELS,
  printKitchenTicket,
} from "./kitchen-ticket"
import { useHeldCart, heldCartConflict } from "./use-held-cart"
import { HeldCartsList } from "./held-carts-list"
import { useHeldCartPages } from "./use-held-cart-pages"

/** What the seller hears and sees once an item is in the cart. */
const ADDED_ITEM_MESSAGE =
  "Added to cart. Add the next item, or open the cart to continue."

/** A form for entering an item by hand: a device, a counted item, a service. */
type SaleEntryKind = "device" | "accessory" | "service"
/**
 * Add-ons already chosen (none for a card's plain Add) and how many to add,
 * so adding asks nothing more unless the menu now needs a choice.
 */
type QuickKeyPreset = { options: CartLineOption[]; quantity?: string }
/**
 * An open add-on panel (owner decision, 4 Dec 2026): under a card's row, at
 * the top of the page for a quick key or the item form, or inside a cart
 * line to change its add-ons. Only one is open; `cancel` settles whoever is
 * waiting for it, `confirm` adds.
 */
type AddonsOpen = {
  token: number
  place: "card" | "page" | "line"
  productId: string
  /** The card whose panel is open: a product's id, or a key's card id. */
  cardId?: string
  /** The cart line a line's panel changes. */
  lineKey?: string
  /** Why the line's last save was refused. */
  message?: string | null
  title: string
  basePrice: string | null
  groups: OptionGroup[]
  draft: AddonDraft
  withQuantity: boolean
  confirm: (options: CartLineOption[], quantity: string) => void
  cancel: () => void
  /**
   * A key the panel adds: tapped again on Add, so the add reads the customer
   * and the cart as they are then, not as they were when the panel opened.
   */
  quickKey?: PosQuickKey
  /** Whether the panel has taken focus since it opened. */
  focused: boolean
}
type SaleEntry = {
  kind: SaleEntryKind
  /** A device item whose card was tapped: the form lists only its units. */
  unitsOf?: { id: string; title: string }
}

/** A body of the Sell page: the keys, the cards, or a form. */
const ENTRY_BODY = "flex flex-col gap-4 text-sm md:gap-6"
/** The scan field above keys and cards, where a scanner types on arrival. */
const PAGE_SCAN_ID = "sell-page-scan"

const ORDER_TYPES_SHOWN: readonly OrderType[] = [
  "dine_in",
  "takeaway",
  "delivery",
]

/** The order tiles' icons, above their words. */
const ORDER_TYPE_ICONS: Readonly<Record<OrderType, IconSvgElement>> = {
  dine_in: Restaurant01Icon,
  takeaway: ShoppingBag01Icon,
  delivery: Motorbike01Icon,
}

export function SellWorkspace({
  open,
  onStartAnother,
  onCompleted,
  initialReplacementFor,
  customerRequest,
  onGuardChange,
}: {
  /** Whether the Sell page shows; the draft is kept while it does not. */
  open: boolean
  onStartAnother: () => void
  onCompleted: () => void
  initialReplacementFor?: string
  /** A customer chosen before the cart, e.g. New sale from a customer. */
  customerRequest?: { id: number; partyId: string }
  onGuardChange?: (guarded: boolean) => void
}) {
  const { user } = useAuth()
  // Changing a saved price follows the per-person permission; seeing every
  // held cart and supplier history stays with the books roles.
  const canOverridePrice = useMemo(() => can(user, "price_override"), [user])
  const booksRole = Boolean(user && isBooksRole(user.role))
  const queryClient = useQueryClient()
  const [discardOpen, setDiscardOpen] = useState(false)
  const [postedSale, setPostedSale] = useState<DocumentView | null>(null)
  const itemEntryRef = useRef<HTMLFieldSetElement | null>(null)
  // Set together with an add's pending flag, so it runs after the commit that
  // re-enables the entry field it focuses (see retainItemEntryFocus).
  const [itemEntryFocusRequest, setItemEntryFocusRequest] = useState<{
    restore: () => void
  } | null>(null)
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
  const [paymentMethod, setPaymentMethod] = useState<SalePaymentMethod>("cash")
  const [nextPaymentAmount, setNextPaymentAmount] = useState<string | null>(
    null
  )
  const [cashReceived, setCashReceived] = useState("")
  const [appliedPayments, setAppliedPayments] = useState<SaleAppliedPayment[]>(
    []
  )
  const appliedPaymentSequence = useRef(0)
  const [cartEditPending, setCartEditPending] = useState(false)
  const handleCartEditPending = useCallback(
    (pending: boolean) => setCartEditPending(pending),
    []
  )
  const [checkoutStep, setCheckoutStep] = useState(0)
  // Review and Sale complete live in the cart, so it shows through them.
  const cartShown =
    checkoutStep !== 0 || Boolean(postedSale) || (cartOpen ?? wide)
  const previousSheetView = useRef<number | "posted">(0)
  // The form staff opened to enter an item by hand, or null when the page
  // shows its section (keys, cards, or a form when the shop has neither).
  const [entry, setEntry] = useState<SaleEntry | null>(null)
  const capabilities = useShopCapabilities()
  // Table service: the order's type and table travel with the held cart, and
  // "Send to kitchen" prints what changed since the order was last saved.
  const tableService = capabilities.table_service
  // Untouched (null), a table service order is dine in; settings may load
  // after the till mounts, so the default is derived, not stored.
  const [orderTypeChoice, setOrderType] = useState<OrderType | "" | null>(null)
  const orderType: OrderType | "" =
    orderTypeChoice ?? (tableService ? "dine_in" : "")
  const [tableLabel, setTableLabel] = useState("")
  // Dine-in guests as typed (digits only); blank leaves it off the receipt.
  const [guests, setGuests] = useState("")
  // Tips and service charge (0122): staff may take the shop's service charge
  // off this sale, and a tip is typed at payment.
  const [serviceChargeRemoved, setServiceChargeRemoved] = useState(false)
  const [tip, setTip] = useState("")
  // The lines the order had when it was last saved (empty for a new order).
  const [kitchenSent, setKitchenSent] = useState<CartLine[]>([])
  // Lines whose note field holds a refused note, so Send can stop first.
  const invalidNotes = useRef(new Set<string>())
  // Delivery shows only when it is on, or when a resumed order already says so.
  const orderTypes = ORDER_TYPES_SHOWN.filter(
    (type) =>
      type !== "delivery" || capabilities.delivery || orderType === "delivery"
  )
  // The shop's quick keys. Sell works without them: a failed read only
  // leaves the Keys tab out.
  const quickKeys = useQuery({
    queryKey: keys.posQuickKeys,
    queryFn: fetchPosQuickKeys,
    staleTime: STALE.reference,
  })
  // With Services switched off (Settings, Features) the Service tab is gone
  // and so are service keys; a resumed sale keeps the service lines it has.
  const servicesOn = capabilities.immediate_services
  const quickKeyPages = useMemo(
    () =>
      (quickKeys.data?.pages ?? [])
        .map((page) =>
          servicesOn
            ? page
            : {
                ...page,
                keys: page.keys.filter((key) => key.kind !== "service"),
              }
        )
        .filter((page) => page.keys.length),
    [quickKeys.data, servicesOn]
  )
  const hasQuickKeys = quickKeyPages.length > 0
  // The till's items carry their product name, brand, type and specs, so
  // Sell reads no catalog or product list.
  const variants = useQuery<SellVariant[]>({
    queryKey: keys.sellVariants,
    queryFn: fetchSellVariants,
  })
  // The Sell page's section (Home's sidebar, the filter row) picks what the
  // page shows; a new section closes the open form and leaves the cart.
  const { view: catalogView, change: changeCatalogView } = useSellCatalogView()
  const [seenSection, setSeenSection] = useState(catalogView.section)
  if (seenSection !== catalogView.section) {
    setSeenSection(catalogView.section)
    setEntry(null)
  }
  const sectionBody =
    catalogView.section === KEYS_SECTION
      ? "keys"
      : catalogView.section === SERVICES_SECTION
        ? "service"
        : catalogView.section
          ? "catalog"
          : null
  // Without a section the till opens on Keys when the shop has quick keys,
  // else on its cards (loading ones too, so focus does not jump when they
  // arrive); a shop with no items, or whose items failed, opens on the
  // device form.
  const pageBody =
    sectionBody ??
    (hasQuickKeys
      ? "keys"
      : variants.isPending || (variants.data?.length ?? 0) > 0
        ? "catalog"
        : "device")
  // A device item's card lists only its units in the device form.
  const deviceUnitsOf =
    entry?.kind === "device" ? (entry.unitsOf ?? null) : null
  const chosenItemTab = entry?.kind ?? pageBody
  // With device tracking off the device form is gone and without quick keys
  // the keys are; either falls back to the item form.
  const shownItemTab =
    chosenItemTab === "keys" && !hasQuickKeys
      ? capabilities.device_identity
        ? "device"
        : "accessory"
      : (chosenItemTab === "device" && !capabilities.device_identity) ||
          (chosenItemTab === "service" && !servicesOn)
        ? "accessory"
        : chosenItemTab
  const [addedItemMessage, setAddedItemMessage] = useState("")
  const periods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
  })
  const parties = useQuery<(SellCustomer | Party)[]>({
    queryKey: keys.sellCustomers,
    queryFn: fetchParties,
  })
  const canEditCatalog = can(user, "catalog_write")
  // The section tabs share the sidebar's order and the person's hiding.
  const sellSections = useSellSections({
    openSection: catalogView.section,
    canEdit: canEditCatalog,
    orderFailed: "The new order was not saved.",
  })
  // The tab marked open, which may be the page's default.
  const sectionTab =
    catalogView.section ??
    (pageBody === "keys"
      ? KEYS_SECTION
      : pageBody === "catalog"
        ? ALL_SECTION
        : undefined)
  // Keys and Services are tabs of their own; any other section is browsed.
  const browsedView = useMemo(
    () =>
      catalogView.section === KEYS_SECTION ||
      catalogView.section === SERVICES_SECTION
        ? { ...catalogView, section: ALL_SECTION }
        : catalogView,
    [catalogView]
  )
  // The search-or-scan field shows over Keys and the cards; a search typed
  // over Keys shows the cards it finds in place of the keys.
  const pageFieldShown = shownItemTab === "keys" || shownItemTab === "catalog"
  const catalogShown =
    shownItemTab === "catalog" ||
    (shownItemTab === "keys" && Boolean(browsedView.q))
  // One field above the tabs both searches the cards and takes scans: it
  // types into the address's search while it has focus (owner decision,
  // 5 Dec 2026).
  const search = useAddressField(browsedView.q, (q) => changeCatalogView({ q }))
  const browsedSection = useMemo(
    () => sectionItems(variants.data ?? [], browsedView.section),
    [variants.data, browsedView.section]
  )
  // A section with nothing to sell yet (a new one) says so and, for catalog
  // editors, offers items to move into it.
  const emptySection =
    variants.data && browsedView.section && browsedSection.length === 0
      ? sellSections.sections.find(
          (section) =>
            section.id === browsedView.section && section.id !== NO_SECTION
        )
      : undefined
  const browsedItems = useMemo(
    () => filterCatalog(variants.data ?? [], browsedView),
    [variants.data, browsedView]
  )
  // A card is a product, its sizes together, so the count is of cards.
  const browsedProducts = useMemo(
    () => new Set(browsedItems.map((item) => item.product_id)).size,
    [browsedItems]
  )
  const itemTitles = useMemo<ReadonlyMap<string, string>>(
    () =>
      new Map(
        (variants.data ?? []).map((variant) => [
          variant.id,
          variantTitle(variant),
        ])
      ),
    [variants.data]
  )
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
  const scaleLabelDraft = useRef<{
    variantId: string
    quantity: string
    price: string | null
  } | null>(null)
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
  const warranties = useQuery({
    queryKey: keys.warranties,
    queryFn: fetchWarrantyPolicies,
    enabled: open && checkoutStep >= 1 && capabilities.warranties,
  })
  const settings = useQuery(settingsQueryOptions())
  const t = useT()
  const isPhone = useIsMobile()

  const [periodId, setPeriodId] = useState("")
  const [reviewPeriodLabel, setReviewPeriodLabel] = useState<string>()
  const [partyId, setPartyId] = useState("")
  // Delivery channel (0125): the cashier's pick; what the sale carries is
  // derived (effectiveSaleChannel), so a stale pick never posts.
  const [channelChoice, setChannelChoice] = useState("")
  const salesChannels = useQuery({
    queryKey: keys.salesChannels,
    queryFn: fetchSalesChannels,
    enabled: open && tableService && capabilities.delivery,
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
  const [warrantyId, setWarrantyId] = useState("")
  const [discount, setDiscount] = useState(zeroMoney)
  const [manualDiscountReason, setManualDiscountReason] = useState("")
  const [memo, setMemo] = useState("")
  const [creditOverrideReason, setCreditOverrideReason] = useState("")
  // Set when a sale comes back over the customer's credit limit, so the
  // owner's "Reason for extra credit" field is shown open.
  const [creditReasonRequested, setCreditReasonRequested] = useState(false)
  const [lookup, setLookup] = useState("")
  const [identifierScannerOpen, setIdentifierScannerOpen] = useState(false)
  const [barcodeScan, setBarcodeScan] = useState("")
  const [barcodeCameraOpen, setBarcodeCameraOpen] = useState(false)
  const [barcodeScanError, setBarcodeScanError] = useState<string | null>(null)
  const [pageScanError, setPageScanError] = useState<string | null>(null)
  const [pageCameraOpen, setPageCameraOpen] = useState(false)
  const [barcodeScanPending, setBarcodeScanPending] = useState(false)
  const barcodeScanInFlight = useRef(false)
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
  // How much of each product the sale holds, for the cards' "n in sale",
  // and each item's plain line, which a card's stepper changes.
  const productOfItem = useMemo<ReadonlyMap<string, string>>(
    () =>
      new Map(
        (variants.data ?? []).map((variant) => [variant.id, variant.product_id])
      ),
    [variants.data]
  )
  const catalogCounts = useMemo(
    () => productCounts(lines, (id) => productOfItem.get(id)),
    [lines, productOfItem]
  )
  // A key is one exact item, so its card counts that item alone.
  const itemCounts = useMemo(() => productCounts(lines, (id) => id), [lines])
  const itemsById = useMemo<ReadonlyMap<string, SellVariant>>(
    () =>
      new Map((variants.data ?? []).map((variant) => [variant.id, variant])),
    [variants.data]
  )
  // Gallery or List, remembered on this device (owner decision, 4 Dec 2026).
  const [sellView, setSellView] = useSellView()
  const viewMenu = <SellViewMenu value={sellView} onChange={setSellView} />
  // The size each product's card shows, once staff pick one.
  const [chosenSizes, setChosenSizes] = useState<ReadonlyMap<string, string>>(
    () => new Map()
  )
  const chooseSize = useCallback((productId: string, variantId: string) => {
    setChosenSizes((current) => new Map(current).set(productId, variantId))
  }, [])
  // The made-to-order items' add-on groups, for the cards' Add-ons chevron.
  // Adding reads the menu fresh again, so a new required group is not missed.
  const optionMenu = useQuery({
    queryKey: keys.optionGroups,
    queryFn: fetchOptionGroups,
    staleTime: 30_000,
  })
  const cardAddons = useMemo(() => {
    const found = new Map<string, "optional" | "required">()
    for (const variant of variants.data ?? []) {
      if (variant.stock_mode !== "made_to_order") continue
      const groups = productOptionGroups(
        optionMenu.data?.groups,
        variant.product_id
      )
      if (groups.length)
        found.set(
          variant.product_id,
          addonsRequired(groups) ? "required" : "optional"
        )
    }
    return found
  }, [optionMenu.data, variants.data])
  // Each item's photo, for the cart lines' thumbnails, and the items whose
  // lines can change their add-ons.
  const variantImages = useMemo(() => {
    const found = new Map<string, string>()
    for (const variant of variants.data ?? [])
      if (variant.image_id) found.set(variant.id, variant.image_id)
    return found
  }, [variants.data])
  const addonItems = useMemo(
    () =>
      new Set(
        (variants.data ?? [])
          .filter((variant) => cardAddons.has(variant.product_id))
          .map((variant) => variant.id)
      ),
    [variants.data, cardAddons]
  )
  const [addons, setAddons] = useState<AddonsOpen | null>(null)
  const addonsRef = useRef<AddonsOpen | null>(null)
  const addonsToken = useRef(0)
  /** The open panel has taken focus, so drawn again it does not. */
  const markAddonsFocused = useCallback(() => {
    const current = addonsRef.current
    if (!current || current.focused) return
    const next = { ...current, focused: true }
    addonsRef.current = next
    setAddons(next)
  }, [])
  /**
   * Opens a panel (closing any other, whose waiter hears a cancel) or with
   * null closes the open one. `settled` closes without a cancel, after an
   * add.
   */
  function showAddons(
    next: Omit<AddonsOpen, "token" | "focused"> | null,
    settled = false
  ) {
    const previous = addonsRef.current
    addonsToken.current += 1
    const opened = next
      ? { ...next, token: addonsToken.current, focused: false }
      : null
    addonsRef.current = opened
    setAddons(opened)
    if (previous && !settled) previous.cancel()
    // Closing a card's or line's panel puts the keyboard back on its
    // chevron, unless something else (another panel, the cart) has taken it
    // meanwhile.
    const toggle =
      previous?.place === "card"
        ? `sell-addons-toggle-${previous.cardId}`
        : previous?.place === "line"
          ? `sell-line-addons-toggle-${previous.lineKey}`
          : null
    if (!next && toggle)
      requestAnimationFrame(() => {
        const active = document.activeElement
        if (active && active !== document.body && active.isConnected) return
        document.getElementById(toggle)?.focus({ preventScroll: true })
      })
  }
  /**
   * A panel's Add: closes it, then adds (`add`, else its key) or answers its
   * waiting form. While the cart is changing it stays open and says so, so
   * the choices are not lost.
   */
  function confirmAddons(
    open: AddonsOpen,
    options: CartLineOption[],
    quantity: string,
    add?: () => void
  ) {
    if (cartBusy && (add || open.quickKey)) {
      const next = {
        ...open,
        message: "Wait for the cart to update, then add again.",
      }
      addonsRef.current = next
      setAddons(next)
      return
    }
    showAddons(null, true)
    if (add) add()
    else if (open.quickKey) tapQuickKey(open.quickKey, { options, quantity })
    else open.confirm(options, quantity)
  }
  function changeAddonDraft(draft: AddonDraft) {
    const current = addonsRef.current
    if (!current) return
    const next = { ...current, draft, message: null }
    addonsRef.current = next
    setAddons(next)
  }
  // Leaving Sell answers a waiting form with a cancel.
  useEffect(() => () => addonsRef.current?.cancel(), [])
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
      : lines.some((line) => line.kind === "device") || warrantyId
        ? "Device sales with a warranty can only use today’s date."
        : buildSettlements(settlement, true).some(
              (entry) =>
                entry.method === "cash" || entry.method === "card_terminal"
            )
          ? "Past-dated sales must be paid by bank transfer or put on account."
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
  // Any chosen period (automatic, hand-picked or reviewed) that is no longer
  // open blocks posting until another one is chosen.
  const periodUnavailable = Boolean(
    periodId &&
    periods.isSuccess &&
    !openPeriodOptions.some((period) => period.value === periodId)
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
  // Brand, type and specs come with each item from the till's list.
  const accessoryChoices = useMemo<AccessoryChoice[]>(
    () =>
      (variants.data ?? [])
        .filter(
          (variant) => variant.tracking_mode === "quantity" && variant.is_active
        )
        .map((variant) => ({
          id: variant.id,
          title: itemTitles.get(variant.id) ?? variant.name,
          brand: variant.brand_name,
          brandLogo: variant.brand_id
            ? { id: variant.brand_id, hasLogo: variant.brand_has_logo }
            : null,
          type: variant.category_name ?? "",
          sku: variant.sku,
          barcode: variant.barcode,
          unit: variant.base_unit_symbol,
          specs: variant.attributes,
        })),
    [variants.data, itemTitles]
  )
  const selectedAccessoryProfile = (unitProfiles.data ?? []).find(
    (profile) => profile.variant_id === accessoryId
  )
  const selectedAccessoryVariant = variants.data?.find(
    (variant) => variant.id === accessoryId
  )
  // The owner's reference cost of the chosen accessory, shown by its price.
  const accessoryCost = selectedAccessoryVariant?.reference_cost ?? null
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
  const openSessions = (cash.data ?? []).filter(
    (session) => session.status === "open"
  )
  // A shop has at most one open till (the database allows no more).
  const openSession = openSessions[0]

  function clearAccessoryDraft() {
    accessoryPriceRequest.current += 1
    accessoryPriceEdit.current += 1
    setAccessoryId("")
    setAccessoryPackId("")
    setAccessoryConversion(null)
    setAccessoryQty("1")
    scaleLabelDraft.current = null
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

  /** Moves focus to an item entry field once the field has rendered. */
  function focusItemEntryField(id: "acc-qty" | "device-price") {
    window.requestAnimationFrame(() =>
      itemEntryRef.current?.querySelector<HTMLInputElement>(`#${id}`)?.focus()
    )
  }

  function selectAccessory(variantId: string, focusQuantity = false) {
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
    // A weighed amount belongs to its label: choosing again starts from one.
    if (
      scaleLabelDraft.current &&
      accessoryQty === scaleLabelDraft.current.quantity
    ) {
      setAccessoryQty("1")
    }
    scaleLabelDraft.current = null
    if (variantId) {
      void loadAccessoryPrice(variantId, partyId, accessoryPriceEdit.current)
      // Quantity and price appear once the accessory is chosen; a pick from
      // the list starts there, while a scan keeps the scan field for the next.
      if (focusQuantity) focusItemEntryField("acc-qty")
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
        setAccessoryPricingError(PACK_PRICE_DENIED_MESSAGE)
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
    // An open add-on panel was priced for the sale as it was; a waiting form
    // hears a cancel.
    showAddons(null)
  }

  async function changeCustomer(nextPartyId: string) {
    if (cartEditPending) {
      toast.error("Wait for the cart change to save before changing customer")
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
      const repriced = await repriceLinesForCustomer(lines, nextPartyId)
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
    if (!customerRequest) return
    if (appliedCustomerRequest.current === customerRequest.id) return
    appliedCustomerRequest.current = customerRequest.id
    applyCustomerRequest(customerRequest.partyId)
  }, [customerRequest])

  // The posted result replaces the review on the same page, so it moves
  // focus to the title like a step change.
  const sheetView = postedSale ? "posted" : checkoutStep
  useEffect(() => {
    if (!open || previousSheetView.current === sheetView) return
    previousSheetView.current = sheetView
    const frame = window.requestAnimationFrame(() => {
      const page = document.querySelector<HTMLElement>(
        '[data-slot="sell-page"]'
      )
      page
        ?.querySelector<HTMLElement>('[data-slot="workspace-title"]')
        ?.focus({ preventScroll: true })
      page?.scrollIntoView?.({ block: "start" })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [open, sheetView])

  const {
    draftGross,
    draftNet: itemsNet,
    cartSettled,
    promotionPreview,
  } = useSaleTotals({ lines, partyId, discount })
  // The shop's service charge offers itself on table service orders that
  // qualify: dine in, or any order type when it is not dine-in only.
  const shopServiceChargePercent = settings.data?.service_charge_percent ?? null
  const serviceChargeOffered = Boolean(
    tableService &&
    shopServiceChargePercent &&
    orderType &&
    (orderType === "dine_in" ||
      settings.data?.service_charge_dine_in_only === false)
  )
  const chargeAmounts = itemsNet
    ? saleChargeAmounts({
        itemsNet,
        serviceChargePercent:
          serviceChargeOffered && !serviceChargeRemoved
            ? shopServiceChargePercent
            : null,
        tipText: tableService ? tip : "",
      })
    : null
  const tipError =
    itemsNet && !chargeAmounts ? "Enter the tip as an amount, like 5." : null
  // What the payments must add up to: the items plus any charges.
  const draftNet = chargeAmounts?.amountDue ?? null
  // The till does not send its manual discount to the preview, so the
  // preview's discount is what the running promotions give.
  const promotionRunning = salePromotionRunning(promotionPreview.data)
  const discountError =
    saleDiscountError(discount, draftGross) ??
    manualDiscountReplacementError({
      discount,
      promotionRunning,
      canOverridePrice,
    })
  const discountReasonShown = manualDiscountReasonNeeded({
    discount,
    promotionRunning,
    canOverridePrice,
  })

  const heldGuard = useRef(false)
  const postingGuard = useRef(false)
  const held = useHeldCart((guarded) => {
    heldGuard.current = guarded
    onGuardChange?.(guarded || postingGuard.current)
  })
  const [heldListOpen, setHeldListOpen] = useState(false)
  const [resumeRequest, setResumeRequest] = useState<string | null>(null)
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

  // A disabled Add control can drop focus to body. Restore entry only if the
  // cashier has not moved focus to another control or auxiliary dialog.
  function retainItemEntryFocus(targetId: string) {
    const origin = document.activeElement
    const entry = itemEntryRef.current
    let moved = !origin || !itemEntryRef.current?.contains(origin)
    const trackFocus = (event: FocusEvent) => {
      if (event.target !== origin && event.target !== document.body)
        moved = true
    }
    document.addEventListener("focusin", trackFocus)
    return () => {
      document.removeEventListener("focusin", trackFocus)
      // The target stays disabled until the cleared pending flag commits, so
      // the frame is requested from an effect after that commit, not here.
      setItemEntryFocusRequest({
        restore: () => {
          if (
            !entry?.isConnected ||
            moved ||
            (document.activeElement !== origin &&
              document.activeElement !== document.body)
          )
            return
          const target = document.getElementById(targetId)
          if (target && !target.matches(":disabled"))
            target.focus({ preventScroll: true })
        },
      })
    }
  }

  useEffect(() => {
    if (!itemEntryFocusRequest) return
    const frame = window.requestAnimationFrame(itemEntryFocusRequest.restore)
    return () => window.cancelAnimationFrame(frame)
  }, [itemEntryFocusRequest])

  function addOnEnter(
    event: KeyboardEvent<HTMLInputElement>,
    add: () => Promise<void>
  ) {
    if (
      event.key !== "Enter" ||
      event.repeat ||
      event.nativeEvent.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return
    event.preventDefault()
    void add()
  }

  /** Looks up a scanned barcode and opens its item's form; true when found. */
  async function scanBarcode(code: string = barcodeScan): Promise<boolean> {
    if (barcodeScanInFlight.current) return false
    const barcode = code.trim()
    if (!barcode) {
      setBarcodeScanError(EMPTY_BARCODE_MESSAGE)
      return false
    }

    barcodeScanInFlight.current = true
    setBarcodeScanPending(true)
    setBarcodeScanError(null)
    try {
      const result = await lookupVariantByBarcode(barcode)
      let variantId: string
      let scaleLabel: { quantity: string; price: string | null } | null = null
      if (result.status === "found") {
        variantId = result.value.id
      } else {
        // Only a barcode no item has is read as a scale label.
        const scale =
          result.reason === "not_found"
            ? await readScaleLabelScan({
                barcode,
                customerId: partyId,
                unitOf: scannedItemUnit,
              })
            : null
        if (scale?.status !== "found") {
          setBarcodeScanError(scale?.message ?? result.message)
          return false
        }
        variantId = scale.variant.id
        scaleLabel = { quantity: scale.quantity, price: scale.price }
      }
      if (await scannedItemLeftSell(variantId)) {
        setBarcodeScanError(ARCHIVED_PRODUCT_ITEM_MESSAGE)
        return false
      }
      if (itemSoldOut(variants.data, variantId)) {
        setBarcodeScanError(SOLD_OUT_ITEM_MESSAGE)
        return false
      }
      setEntry({ kind: "accessory" })
      selectAccessory(variantId)
      if (scaleLabel) {
        setAccessoryQty(scaleLabel.quantity)
        scaleLabelDraft.current = { variantId, ...scaleLabel }
      }
      setBarcodeScan("")
      return true
    } finally {
      barcodeScanInFlight.current = false
      setBarcodeScanPending(false)
    }
  }

  /**
   * Adds the device whose IMEI or serial was typed in the device form, or,
   * given `scanned`, one scanned on the page at its saved price. Says how
   * it went, so a page scan no device has can try a barcode next.
   */
  async function addDevice(
    scanned?: string
  ): Promise<"added" | "not_found" | "refused"> {
    if (deviceAddInFlight.current) return "refused"
    const fromPage = scanned !== undefined
    setLookupError(null)
    setAddedItemMessage("")
    const code = (scanned ?? lookup).trim()
    if (!code) {
      setLookupError(EMPTY_IDENTIFIER_MESSAGE)
      return "refused"
    }
    deviceAddInFlight.current = true
    const restoreFocus = retainItemEntryFocus(
      fromPage ? PAGE_SCAN_ID : "imei-lookup"
    )
    setDeviceAddPending(true)
    try {
      const found = await lookupSellableDevice(code, cartDeviceIds(lines))
      if (found.status === "rejected") {
        setLookupError(found.message)
        return found.reason === "not_found" ? "not_found" : "refused"
      }
      const device = found.value
      if (await scannedItemLeftSell(device.variant_id)) {
        setLookupError(ARCHIVED_PRODUCT_ITEM_MESSAGE)
        return "refused"
      }
      const priced = await resolveLinePrice({
        kind: "variant",
        id: device.variant_id,
        enteredPrice: fromPage ? "" : price,
        customerId: partyId,
        canOverridePrice,
      })
      setLines((current) => [
        ...current,
        deviceCartLine(
          device,
          priced,
          itemTitles.get(device.variant_id) ??
            variants.data?.find((variant) => variant.id === device.variant_id)
              ?.name
        ),
      ])
      if (!fromPage) {
        setLookup("")
        setPrice("")
      }
      setAddedItemMessage(ADDED_ITEM_MESSAGE)
      return "added"
    } catch (error) {
      // resolveLinePrice throws plain Errors with staff-facing text (no saved
      // price, price change not allowed); API errors carry theirs too.
      setLookupError(error instanceof Error ? error.message : "Lookup failed")
      return "refused"
    } finally {
      deviceAddInFlight.current = false
      setDeviceAddPending(false)
      restoreFocus()
    }
  }

  /**
   * The options for a made-to-order item with linked groups (owner decision
   * D3): undefined when it has none, null when staff cancel. The menu is read
   * fresh enough that a new required group is never skipped.
   */
  async function pickItemOptions(
    variantId: string,
    title: string,
    basePrice: string | null
  ): Promise<CartLineOption[] | null | undefined> {
    const variant = variants.data?.find((item) => item.id === variantId)
    if (variant?.stock_mode !== "made_to_order") return undefined
    const menu = await queryClient.fetchQuery({
      queryKey: keys.optionGroups,
      queryFn: fetchOptionGroups,
      staleTime: 30_000,
    })
    const groups = productOptionGroups(menu.groups, variant.product_id)
    if (groups.length === 0) return undefined
    return new Promise((resolve) => {
      showAddons({
        place: "page",
        productId: variant.product_id,
        title,
        basePrice,
        groups,
        draft: addonDraft(),
        // The form has its own quantity.
        withQuantity: false,
        confirm: (options) => resolve(options),
        cancel: () => resolve(null),
      })
    })
  }

  async function addAccessory() {
    if (
      accessoryAddInFlight.current ||
      // A cart line save in flight could change the line this add joins.
      cartEditPending ||
      accessoryPricingPending ||
      accessoryPricingError ||
      !accessoryPriceSource
    ) {
      return
    }
    setAddedItemMessage("")
    const checked = validateAccessoryDraft({
      variantId: accessoryId,
      quantity: accessoryQty,
      enteredPrice: accessoryPrice,
    })
    if (!checked.ok) {
      if (checked.field === "quantity") {
        setAccessoryQuantityError(checked.message)
      } else {
        setAccessoryPriceError(checked.message)
      }
      return
    }
    // The product may have been archived after the accessory was chosen.
    if (itemLeftSell(variants.data, accessoryId)) {
      setAccessoryPriceError(ARCHIVED_PRODUCT_ITEM_MESSAGE)
      return
    }
    if (itemSoldOut(variants.data, accessoryId)) {
      setAccessoryPriceError(SOLD_OUT_ITEM_MESSAGE)
      return
    }
    const selectedPack = accessoryPackId || undefined
    const selectedVariant = variants.data?.find(
      (item) => item.id === accessoryId
    )
    const accessoryTitle = selectedVariant
      ? (itemTitles.get(selectedVariant.id) ?? selectedVariant.name)
      : "This accessory"
    let options: CartLineOption[] | undefined
    if (!selectedPack) {
      accessoryAddInFlight.current = true
      const sequence = customerChangeSequence.current
      try {
        const picked = await pickItemOptions(
          accessoryId,
          accessoryTitle,
          checked.value.unitPrice
        )
        // Its price was for the customer before the change.
        if (picked === null || customerChangeSequence.current !== sequence)
          return
        options = picked
      } catch (error) {
        setAccessoryPriceError(
          error instanceof Error
            ? error.message
            : "Could not read this item's options. Try again."
        )
        return
      } finally {
        accessoryAddInFlight.current = false
      }
    }
    // A sale carries each accessory once: the same accessory with the same
    // options joins its line.
    const repeat = planAccessoryRepeat({
      lines: committedLines.current,
      variantId: accessoryId,
      packVersionId: selectedPack,
      quantity: checked.value.quantity,
      unitPrice: options
        ? addMoney(checked.value.unitPrice, optionsTotal(options))
        : checked.value.unitPrice,
      title: accessoryTitle,
      optionsKey: options ? optionsKey(options.map((option) => option.id)) : "",
    })
    if (repeat.kind === "refused") {
      setAccessoryQuantityError(repeat.message)
      return
    }
    // A price label joining its line: the joined quantity comes from the
    // amounts, so the line still charges exactly what the labels say.
    const priceLabel = scaleLabelDraft.current
    let mergedQuantity = repeat.kind === "merge" ? repeat.quantity : ""
    if (
      repeat.kind === "merge" &&
      priceLabel?.price &&
      priceLabel.variantId === accessoryId &&
      priceLabel.quantity === accessoryQty &&
      !selectedPack
    ) {
      const joined = quantityWithPriceLabel({
        quantity: repeat.line.quantity,
        unitPrice: repeat.line.unit_price,
        labelPrice: priceLabel.price,
      })
      if (!joined) {
        setAccessoryQuantityError(
          `This label can't join the ${repeat.line.label} line at an exact weight. Enter the quantity by hand.`
        )
        return
      }
      mergedQuantity = joined
    } else if (
      repeat.kind !== "merge" &&
      priceLabel?.price &&
      priceLabel.variantId === accessoryId &&
      priceLabel.quantity === accessoryQty &&
      !selectedPack &&
      multiplyMoneyByQuantity(
        checked.value.unitPrice,
        checked.value.quantity
      ) !== multiplyMoneyByQuantity(priceLabel.price, "1")
    ) {
      // The price changed after the label was read (another customer or a
      // typed price), so its quantity no longer charges the label's price.
      setAccessoryQuantityError(
        `The price changed after the label was scanned, so ${checked.value.quantity} no longer charges the label's ${priceLabel.price}. Scan the label again or enter the quantity by hand.`
      )
      return
    }
    accessoryAddInFlight.current = true
    const restoreFocus = retainItemEntryFocus("sell-barcode-scan")
    setAccessoryAddPending(true)
    setAccessoryQuantityError(null)
    setAccessoryPriceError(null)
    try {
      if (repeat.kind === "merge") {
        const merged = await editAccessoryLine({
          line: repeat.line,
          quantity: mergedQuantity,
          unitPrice: repeat.line.unit_price,
          customerId: partyId,
          canOverridePrice,
        })
        if (!merged.ok) {
          setAccessoryQuantityError(merged.message)
          return
        }
        // The merged quantity was worked out from the line as it was. If the
        // line was edited or removed meanwhile, add nothing and say so.
        const unchanged = committedLines.current.some(
          (item) => item === repeat.line
        )
        if (!unchanged) {
          setAccessoryQuantityError(CART_CHANGED_DURING_ADD_MESSAGE)
          return
        }
        setLines((current) =>
          current.map((item) =>
            item === repeat.line ? { ...item, ...merged.patch } : item
          )
        )
        clearAccessoryDraft()
        setAddedItemMessage(ADDED_ITEM_MESSAGE)
        return
      }
      const prepared = await prepareAccessoryLine({
        variantId: accessoryId,
        packVersionId: selectedPack,
        quantity: checked.value.quantity,
        enteredPrice: accessoryPrice,
        customerId: partyId,
        canOverridePrice,
        variant: variants.data?.find((item) => item.id === accessoryId),
        title: itemTitles.get(accessoryId),
        stockPrecisionClass:
          selectedAccessoryProfile?.stock_precision_class ?? null,
        packSymbol: selectedAccessoryPack?.symbol,
      })
      const preparedLine = options
        ? withOptionsPrice(prepared.line, options)
        : prepared.line
      setLines((current) => [...current, preparedLine])
      clearAccessoryDraft()
      setAddedItemMessage(ADDED_ITEM_MESSAGE)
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
      restoreFocus()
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
    const checked = validateServiceDraft(servicePrice)
    if (!checked.ok) {
      setServicePriceError(checked.message)
      return
    }
    const repeatedService = lines.some(
      (line) => line.kind === "service" && line.service_id === serviceId
    )
    if (repeatedService) {
      setServicePriceError(
        repeatedServiceMessage(
          services.data?.find((item) => item.id === serviceId)?.name ??
            "This service"
        )
      )
      return
    }
    serviceAddInFlight.current = true
    const restoreFocus = retainItemEntryFocus("sell-svc")
    setServiceAddPending(true)
    setServicePriceError(null)
    try {
      const line = await prepareServiceLine({
        serviceId,
        enteredPrice: servicePrice,
        customerId: partyId,
        canOverridePrice,
        serviceName: services.data?.find((item) => item.id === serviceId)?.name,
      })
      setLines((current) => [...current, line])
      clearServiceDraft()
      setAddedItemMessage(ADDED_ITEM_MESSAGE)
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
      restoreFocus()
    }
  }

  // Quick key taps run one after another, each against the cart the one
  // before left, so fast taps on one key add up instead of racing.
  const quickKeyQueue = useRef<Promise<void>>(Promise.resolve())
  const [quickKeysBusy, setQuickKeysBusy] = useState(0)
  const [quickKeyError, setQuickKeyError] = useState<string | null>(null)

  /** A sold-out key shows Sold out (owner decision D5) and does not add. */
  function quickKeySoldOut(key: PosQuickKey) {
    return (
      key.kind === "variant" &&
      (Boolean(key.sold_out) || itemSoldOut(variants.data, key.id))
    )
  }

  function quickKeyAvailable(key: PosQuickKey) {
    if (!key.available || quickKeySoldOut(key)) return false
    if (key.kind === "variant") return !itemLeftSell(variants.data, key.id)
    return (
      services.data === undefined ||
      services.data.some(
        (service) => service.id === key.id && service.is_active
      )
    )
  }

  function tapQuickKey(key: PosQuickKey, preset?: QuickKeyPreset) {
    setAddedItemMessage("")
    setQuickKeyError(null)
    if (cartBusy) {
      setQuickKeyError("Wait for the cart to update, then tap again.")
      return
    }
    // A card's + or an add-on panel can still reach an item marked sold out
    // after it was added; it does not add (owner decision D5).
    if (quickKeySoldOut(key)) {
      setQuickKeyError(`${key.name} is sold out.`)
      return
    }
    const customerId = partyId
    const sequence = customerChangeSequence.current
    setQuickKeysBusy((count) => count + 1)
    quickKeyQueue.current = quickKeyQueue.current
      .then(() => addQuickKey(key, customerId, sequence, preset))
      .finally(() => setQuickKeysBusy((count) => count - 1))
  }

  /**
   * A card on the Sell page: an item counted by quantity adds like its quick
   * key would; a device item lists its units in stock to pick one.
   */
  function pickCatalogItem(variant: SellVariant, preset?: QuickKeyPreset) {
    if (variant.tracking_mode !== "quantity") {
      setEntry({
        kind: "device",
        unitsOf: {
          id: variant.id,
          title: itemTitles.get(variant.id) ?? variant.product_name,
        },
      })
      setAddedItemMessage("")
      setQuickKeyError(null)
      return
    }
    tapQuickKey(
      {
        kind: "variant",
        id: variant.id,
        name: itemTitles.get(variant.id) ?? variant.product_name,
        available: variant.is_active,
        price: variant.base_selling_price,
        image_id: variant.image_id,
        sold_out: variant.sold_out,
      },
      preset
    )
  }

  /**
   * A card's stepper: up adds one more to the item's plain line, down takes
   * one off it, and at one removes it. Steps queue behind any add still on
   * its way, so fast taps add up.
   */
  function stepCatalogItem(variant: SellVariant, direction: 1 | -1) {
    if (direction === 1) {
      pickCatalogItem(variant, { options: [] })
      return
    }
    takeOneOff(variant.id)
  }
  /** A key's Add and stepper, as a card's: one more or one fewer. */
  function stepQuickKey(key: PosQuickKey, direction: 1 | -1) {
    if (direction === 1) tapQuickKey(key, { options: [] })
    else if (key.kind === "variant") takeOneOff(key.id)
  }
  /** Takes one off the item's plain line, removing it at one. */
  function takeOneOff(variantId: string) {
    setAddedItemMessage("")
    setQuickKeyError(null)
    if (cartBusy) {
      setQuickKeyError("Wait for the cart to update, then tap again.")
      return
    }
    quickKeyQueue.current = quickKeyQueue.current.then(() => {
      const line = committedLines.current.find(
        (item): item is Extract<CartLine, { kind: "accessory" }> =>
          item.kind === "accessory" &&
          item.variant_id === variantId &&
          !item.pack_version_id &&
          !item.options?.length
      )
      if (!line) return
      // A fixed discount could end up above the line; the cart checks it.
      if (line.discount_amount) {
        setQuickKeyError(
          `${line.label} has a discount. Change its quantity in the cart.`
        )
        return
      }
      const quantity = Number(line.quantity)
      if (Number.isInteger(quantity) && quantity > 1)
        flushSync(() =>
          setLines((current) =>
            current.map((item) =>
              item.key === line.key
                ? { ...item, quantity: String(quantity - 1) }
                : item
            )
          )
        )
      else flushSync(() => removeLine(line.key))
    })
  }
  /** The open card's panel, drawn by the grid under the card's row. */
  function cardAddonPanel(
    product: SellProduct,
    chosen: SellVariant,
    width: number
  ) {
    const open = addons
    if (open?.place !== "card" || open.cardId !== product.id) return null
    const title =
      product.sizes.length > 1
        ? `${chosen.product_name} ${sizeLabel(chosen)}`
        : chosen.product_name
    // The panel's padding, and its two columns from sm up.
    const room = width >= 640 ? width / 2 - 38 : width - 32
    return (
      <SellAddonPanel
        id={`sell-addons-${product.id}`}
        title={title}
        basePrice={chosen.base_selling_price}
        groups={open.groups}
        draft={open.draft}
        onDraftChange={changeAddonDraft}
        autoFocus={!open.focused}
        onFocused={markAddonsFocused}
        sizes={
          product.sizes.length > 1 ? (
            <SellSizePicker
              product={product}
              chosen={chosen}
              width={Math.floor(room)}
              onChoose={chooseSize}
            />
          ) : undefined
        }
        withQuantity
        message={open.message}
        onCancel={() => showAddons(null)}
        onConfirm={(options, quantity) =>
          confirmAddons(open, options, quantity, () =>
            pickCatalogItem(chosen, { options, quantity })
          )
        }
      />
    )
  }
  /** A card's Add-ons chevron: opens its panel under the row, or closes it. */
  function toggleCardAddons(productId: string) {
    const open = addonsRef.current
    if (open?.place === "card" && open.cardId === productId) {
      showAddons(null)
      return
    }
    const groups = productOptionGroups(optionMenu.data?.groups, productId)
    if (!groups.length) return
    setAddedItemMessage("")
    setQuickKeyError(null)
    showAddons({
      place: "card",
      productId,
      cardId: productId,
      title:
        variants.data?.find((item) => item.product_id === productId)
          ?.product_name ?? "",
      // The card's chosen size gives the price and the item.
      basePrice: null,
      groups,
      draft: addonDraft(),
      withQuantity: true,
      confirm: () => {},
      cancel: () => {},
    })
  }
  /** A key's Add-ons chevron: opens its panel under the key's row, or closes it. */
  function toggleKeyAddons(key: PosQuickKey) {
    const cardId = quickKeyCardId(key)
    const open = addonsRef.current
    if (open?.place === "card" && open.cardId === cardId) {
      showAddons(null)
      return
    }
    const item = key.kind === "variant" ? itemsById.get(key.id) : undefined
    if (!item) return
    const groups = productOptionGroups(optionMenu.data?.groups, item.product_id)
    if (!groups.length) return
    setAddedItemMessage("")
    setQuickKeyError(null)
    showAddons({
      place: "card",
      productId: item.product_id,
      cardId,
      title: itemTitles.get(key.id) ?? key.name,
      basePrice: key.price ?? item.base_selling_price,
      groups,
      draft: addonDraft(),
      withQuantity: true,
      quickKey: key,
      confirm: () => {},
      cancel: () => {},
    })
  }
  /** The open key's panel, drawn by the grid under the key's row. */
  function keyAddonPanel(key: PosQuickKey) {
    const open = addons
    const cardId = quickKeyCardId(key)
    if (open?.place !== "card" || open.cardId !== cardId) return null
    return (
      <SellAddonPanel
        id={`sell-addons-${cardId}`}
        title={open.title}
        basePrice={open.basePrice}
        groups={open.groups}
        draft={open.draft}
        onDraftChange={changeAddonDraft}
        autoFocus={!open.focused}
        onFocused={markAddonsFocused}
        withQuantity
        message={open.message}
        onCancel={() => showAddons(null)}
        onConfirm={(options, quantity) =>
          confirmAddons(open, options, quantity)
        }
      />
    )
  }
  /** A cart line's Add-ons chevron: opens its panel in the line, or closes it. */
  function toggleLineAddons(key: string) {
    const open = addonsRef.current
    if (open?.place === "line" && open.lineKey === key) {
      showAddons(null)
      return
    }
    const line = lines.find(
      (item): item is Extract<CartLine, { kind: "accessory" }> =>
        item.key === key && item.kind === "accessory"
    )
    const productId = variants.data?.find(
      (item) => item.id === line?.variant_id
    )?.product_id
    const groups = productOptionGroups(optionMenu.data?.groups, productId)
    if (!line || !productId || !groups.length) return
    showAddons({
      place: "line",
      productId,
      lineKey: key,
      title: line.label,
      // The line's own price without its add-ons, so a changed price keeps
      // its change.
      basePrice: withChangedOptions(line, []).unit_price,
      groups,
      draft: addonDraft(line.options, groups),
      withQuantity: false,
      confirm: () => {},
      cancel: () => {},
    })
  }
  /**
   * Saves a line's new add-ons: its price follows them, and when another
   * line already has this item with the same add-ons the two become one.
   */
  function saveLineAddons(key: string, options: CartLineOption[]) {
    const line = committedLines.current.find(
      (item): item is Extract<CartLine, { kind: "accessory" }> =>
        item.key === key && item.kind === "accessory"
    )
    const open = addonsRef.current
    if (!line || !open) {
      showAddons(null, true)
      return
    }
    const refuse = (message: string) => {
      const next = { ...open, message }
      addonsRef.current = next
      setAddons(next)
    }
    if (checkoutPending) {
      refuse("Wait for the cart to update, then save again.")
      return
    }
    const nextKey = optionsKey(options.map((option) => option.id))
    if (nextKey === lineOptionsKey(line)) {
      showAddons(null, true)
      return
    }
    const changed = withChangedOptions(line, options)
    const repeat = planAccessoryRepeat({
      lines: committedLines.current.filter((item) => item.key !== key),
      variantId: line.variant_id,
      packVersionId: line.pack_version_id,
      quantity: line.quantity,
      unitPrice: changed.unit_price,
      title: line.label,
      optionsKey: nextKey,
    })
    if (repeat.kind === "refused") {
      refuse(repeat.message)
      return
    }
    // Joining the other line would drop this line's own discount, note or
    // price check.
    if (
      repeat.kind === "merge" &&
      (line.discount_amount ||
        line.discount_percent ||
        line.note ||
        line.price_needs_confirmation ||
        line.attention)
    ) {
      refuse(
        `${line.label} is already in the cart with these add-ons. Change that line, or remove this line's discount or note first.`
      )
      return
    }
    if (repeat.kind === "merge") {
      // The keyboard goes back to the line the two became.
      addonsRef.current = { ...open, lineKey: repeat.line.key }
      showAddons(null, true)
      setLines((current) =>
        current
          .filter((item) => item.key !== key)
          .map((item) =>
            item.key === repeat.line.key && item.kind === "accessory"
              ? { ...item, quantity: repeat.quantity }
              : item
          )
      )
      return
    }
    showAddons(null, true)
    setLines((current) =>
      current.map((item) => (item.key === key ? changed : item))
    )
  }
  /** The open line's panel, drawn inside its cart line. */
  function lineAddonPanel() {
    const open = addons
    if (open?.place !== "line") return null
    const line = lines.find(
      (item): item is Extract<CartLine, { kind: "accessory" }> =>
        item.key === open.lineKey && item.kind === "accessory"
    )
    if (!line) return null
    return (
      <SellAddonPanel
        id={`sell-line-addons-${line.key}`}
        title={line.label}
        basePrice={open.basePrice}
        groups={open.groups}
        draft={open.draft}
        onDraftChange={changeAddonDraft}
        autoFocus={!open.focused}
        onFocused={markAddonsFocused}
        confirmLabel="Save"
        fixedQuantity={line.quantity}
        message={open.message}
        onCancel={() => showAddons(null)}
        onConfirm={(options) => saveLineAddons(line.key, options)}
      />
    )
  }
  // Cards are memoized; stable callbacks keep a cart change from redrawing
  // every card.
  const catalogActions = useRef({
    pickCatalogItem,
    stepCatalogItem,
    stepQuickKey,
    toggleCardAddons,
    toggleKeyAddons,
    toggleLineAddons,
  })
  useEffect(() => {
    catalogActions.current = {
      pickCatalogItem,
      stepCatalogItem,
      stepQuickKey,
      toggleCardAddons,
      toggleKeyAddons,
      toggleLineAddons,
    }
  })
  // A card's Add adds the size alone; its add-ons come from its panel.
  const onPickCatalogItem = useCallback(
    (variant: SellVariant) =>
      catalogActions.current.pickCatalogItem(variant, { options: [] }),
    []
  )
  const onCardAddons = useCallback(
    (productId: string) => catalogActions.current.toggleCardAddons(productId),
    []
  )
  const onLineAddons = useCallback(
    (key: string) => catalogActions.current.toggleLineAddons(key),
    []
  )
  const onStepCatalogItem = useCallback(
    (variant: SellVariant, direction: 1 | -1) =>
      catalogActions.current.stepCatalogItem(variant, direction),
    []
  )
  // A key's Add adds its item alone, as a card's does.
  const onAddQuickKey = useCallback(
    (key: PosQuickKey) => catalogActions.current.stepQuickKey(key, 1),
    []
  )
  const onStepQuickKey = useCallback(
    (key: PosQuickKey, direction: 1 | -1) =>
      catalogActions.current.stepQuickKey(key, direction),
    []
  )
  const onKeyAddons = useCallback(
    (key: PosQuickKey) => catalogActions.current.toggleKeyAddons(key),
    []
  )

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

  /** Opens a key's item in its own form to enter its amount or price. */
  function openQuickKeyInForm(key: PosQuickKey) {
    if (key.kind === "variant") {
      setEntry({ kind: "accessory" })
      selectAccessory(key.id, true)
    } else {
      setEntry({ kind: "service" })
      selectService(key.id)
    }
  }

  /**
   * Adds one of the key's item at its saved price for the customer: a
   * repeat joins the item's line, a service already in the cart is refused.
   * A weighed item or one with no saved price opens its form instead.
   */
  async function addQuickKey(
    key: PosQuickKey,
    customerId: string,
    sequence: number,
    preset?: QuickKeyPreset
  ): Promise<void> {
    const customerChanged = () => customerChangeSequence.current !== sequence
    try {
      const precision =
        key.kind === "variant"
          ? ((await scannedItemUnit(key.id))?.precision ?? null)
          : null
      if (precision === "measured") {
        if (customerChanged()) setQuickKeyError(CART_CHANGED_DURING_ADD_MESSAGE)
        else openQuickKeyInForm(key)
        return
      }
      const resolved = await resolvePrice(
        key.kind,
        key.id,
        customerId || undefined
      )
      if (customerChanged()) {
        setQuickKeyError(CART_CHANGED_DURING_ADD_MESSAGE)
        return
      }
      if (!resolved.price) {
        openQuickKeyInForm(key)
        return
      }
      const priced = { resolved, unitPrice: resolved.price, overridden: false }
      const cart = committedLines.current
      if (key.kind === "service") {
        if (
          cart.some(
            (line) => line.kind === "service" && line.service_id === key.id
          )
        ) {
          setQuickKeyError(repeatedServiceMessage(key.name))
          return
        }
        const line = serviceLineAtPrice({
          serviceId: key.id,
          priced,
          serviceName:
            services.data?.find((service) => service.id === key.id)?.name ??
            key.name,
        })
        flushSync(() => setLines((current) => [...current, line]))
      } else {
        const title = itemTitles.get(key.id) ?? key.name
        const quantity = preset?.quantity ?? "1"
        let options: CartLineOption[] | undefined = preset?.options.length
          ? preset.options
          : undefined
        const variant = variants.data?.find((item) => item.id === key.id)
        if (variant?.stock_mode === "made_to_order") {
          // The menu is read fresh enough that a new required group, or a
          // choice taken off it, is never skipped.
          const menu = await queryClient.fetchQuery({
            queryKey: keys.optionGroups,
            queryFn: fetchOptionGroups,
            staleTime: 30_000,
          })
          const groups = productOptionGroups(menu.groups, variant.product_id)
          if (groups.length) {
            const draft = addonDraft(preset?.options, groups)
            const current = chosenOptions(groups, draft.selected)
            // A card's or key's choices ask only when they no longer fit
            // the menu (a required group added since it was drawn).
            if (
              !preset ||
              current.length !== preset.options.length ||
              !addonsComplete(groups, draft.selected)
            ) {
              if (customerChanged()) {
                setQuickKeyError(CART_CHANGED_DURING_ADD_MESSAGE)
                return
              }
              showAddons({
                place: "page",
                productId: variant.product_id,
                title,
                basePrice: resolved.price,
                groups,
                draft: { ...draft, quantity: Number(quantity) || 1 },
                withQuantity: true,
                quickKey: key,
                confirm: () => {},
                cancel: () => {},
              })
              return
            }
            // The menu's own names and prices, in its order.
            options = current.length ? current : undefined
          }
        }
        if (customerChanged()) {
          setQuickKeyError(CART_CHANGED_DURING_ADD_MESSAGE)
          return
        }
        const repeat = planAccessoryRepeat({
          lines: committedLines.current,
          variantId: key.id,
          packVersionId: undefined,
          quantity,
          unitPrice: options
            ? addMoney(resolved.price, optionsTotal(options))
            : resolved.price,
          title,
          optionsKey: options
            ? optionsKey(options.map((option) => option.id))
            : "",
        })
        if (repeat.kind === "refused") {
          setQuickKeyError(repeat.message)
          return
        }
        if (repeat.kind === "merge") {
          flushSync(() =>
            setLines((current) =>
              current.map((item) =>
                item === repeat.line
                  ? { ...item, quantity: repeat.quantity }
                  : item
              )
            )
          )
        } else {
          const line = accessoryLineAtPrice({
            variantId: key.id,
            quantity,
            priced,
            variant,
            title,
            stockPrecisionClass: precision,
          })
          const pricedLine = options ? withOptionsPrice(line, options) : line
          flushSync(() => setLines((current) => [...current, pricedLine]))
        }
      }
      setAddedItemMessage(ADDED_ITEM_MESSAGE)
    } catch (error) {
      setQuickKeyError(
        error instanceof ApiRequestError
          ? error.message
          : "Could not add this key. Try again."
      )
    }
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

  const removeLine = useCallback(
    (key: string) => {
      setLines((current) =>
        clearResolvedRepeats(current.filter((item) => item.key !== key))
      )
      if (lines.length === 1) {
        itemEntryRef.current
          ?.querySelector<HTMLElement>(
            '[data-sell-body] input, [data-sell-body] [role="combobox"]'
          )
          ?.focus({ preventScroll: true })
      }
    },
    [lines.length, setLines]
  )
  const acceptScannedIdentifier = useCallback((identifier: string) => {
    setLookup(identifier)
    setLookupError(null)
  }, [])
  const markNoteInvalid = useCallback((key: string, invalid: boolean) => {
    if (invalid) invalidNotes.current.add(key)
    else invalidNotes.current.delete(key)
  }, [])
  const saveLineNote = useCallback((key: string, note: string) => {
    setLines((current) =>
      current.map((item) => {
        if (item.key !== key) return item
        const { note: _previous, ...rest } = item
        return (note ? { ...rest, note } : rest) as CartLine
      })
    )
  }, [])
  const confirmLine = useCallback(
    (key: string) => {
      setLines((current) =>
        current.map((item) =>
          item.key === key ? { ...item, price_needs_confirmation: false } : item
        )
      )
    },
    [setLines]
  )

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
      const result = await editAccessoryLine({
        line,
        quantity,
        unitPrice,
        customerId: partyId,
        canOverridePrice,
      })
      if (!result.ok) return result.message
      setLines((current) =>
        current.map((item) =>
          item.key === key && item.kind === "accessory"
            ? { ...item, ...result.patch }
            : item
        )
      )
      return null
    },
    [lines, partyId, canOverridePrice, setLines]
  )

  const saveServiceEdit = useCallback(
    async (key: string, unitPrice: string): Promise<string | null> => {
      const line = lines.find(
        (item): item is Extract<CartLine, { kind: "service" }> =>
          item.key === key && item.kind === "service"
      )
      if (!line) return "Line is no longer in the cart"
      const result = await editPricedLine({
        line,
        unitPrice,
        customerId: partyId,
        canOverridePrice,
      })
      if (!result.ok) return result.message
      setLines((current) =>
        current.map((item) =>
          item.key === key && item.kind === "service"
            ? { ...item, ...result.patch }
            : item
        )
      )
      return null
    },
    [lines, partyId, canOverridePrice, setLines]
  )

  const saveDeviceEdit = useCallback(
    async (key: string, unitPrice: string): Promise<string | null> => {
      const line = lines.find(
        (item): item is Extract<CartLine, { kind: "device" }> =>
          item.key === key && item.kind === "device"
      )
      if (!line) return "Line is no longer in the cart"
      const result = await editPricedLine({
        line,
        unitPrice,
        customerId: partyId,
        canOverridePrice,
      })
      if (!result.ok) return result.message
      setLines((current) =>
        current.map((item) =>
          item.key === key && item.kind === "device"
            ? { ...item, ...result.patch }
            : item
        )
      )
      return null
    },
    [lines, partyId, canOverridePrice, setLines]
  )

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
  // Taps still being priced hold checkout, so Hold, Send to kitchen, Continue
  // and cart edits never act on a cart missing a tapped item.
  const checkoutPending = cartBusy || quickKeysBusy > 0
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
  // Warranty, discount, date, accounting period and memo sit behind "More
  // details" (calm-flow rule 5). The section opens itself when something
  // there needs attention: no period can be preselected, the chosen one
  // became unavailable, the date rules failed or reject the date, an earlier
  // date is set, a warranty, discount, reason or memo is kept, or the owner's
  // sale came back over the credit limit. Once opened
  // it stays open so choosing a period never collapses it.
  const periodNeedsChoice =
    periods.isSuccess &&
    !periodId &&
    (!transactionDate.state.effectiveDate ||
      !defaultPeriodId(periods.data, transactionDate.state.effectiveDate))
  const moreDetailsNeedAttention =
    periodNeedsChoice ||
    periodUnavailable ||
    Boolean(transactionDate.error) ||
    Boolean(transactionDate.state.dateError) ||
    Boolean(transactionDate.state.reasonError) ||
    transactionDate.dirty ||
    memo.trim() !== "" ||
    warrantyId !== "" ||
    !moneyEqual(discount, zeroMoney()) ||
    Boolean(discountError) ||
    (discountReasonShown && manualDiscountReason.trim() !== "") ||
    creditOverrideReason.trim() !== "" ||
    (creditReasonRequested && user?.role === "owner")
  const [moreDetailsOpen, setMoreDetailsOpen] = useState(false)
  /* oxlint-disable react/set-state-in-effect -- latch More details open once something there needs attention */
  useEffect(() => {
    if (moreDetailsNeedAttention && checkoutStep === 1) setMoreDetailsOpen(true)
  }, [moreDetailsNeedAttention, checkoutStep])
  /* oxlint-enable react/set-state-in-effect */
  const moreDetailsExpanded =
    moreDetailsOpen || (moreDetailsNeedAttention && checkoutStep === 1)
  const moreDetailsSummary = [
    transactionDate.reviewDate,
    periodUnavailable
      ? undefined
      : openPeriodOptions.find((period) => period.value === periodId)?.label,
  ]
    .filter(Boolean)
    .join(" · ")
  const loading =
    periods.isPending ||
    parties.isPending ||
    variants.isPending ||
    services.isPending ||
    cash.isPending ||
    settings.isPending

  const remainingBalance = remainingSaleBalance(draftNet, settlement)
  const nextAmount =
    nextPaymentAmount ??
    (remainingBalance && moneyPositive(remainingBalance)
      ? remainingBalance
      : zeroMoney())
  const nextSettlement = applySalePayment(settlement, paymentMethod, nextAmount)
  const canApplyPayment = Boolean(
    nextSettlement &&
    remainingBalance &&
    moneyAtLeast(remainingBalance, nextAmount) &&
    (paymentMethod !== "card" || settlement.terminal_reference.trim()) &&
    (paymentMethod !== "cash" ||
      !cashReceived.trim() ||
      moneyAtLeast(cashReceived, nextAmount))
  )
  // The payment typed but not yet added; Complete sale adds it first.
  const pendingPayment: Omit<SaleAppliedPayment, "id"> | null =
    canApplyPayment && nextSettlement
      ? {
          method: paymentMethod,
          amount: parseStaffMoney(nextAmount)!,
          ...(paymentMethod === "cash" && cashReceived.trim()
            ? {
                change: saleCashChange(cashReceived, nextAmount) ?? zeroMoney(),
              }
            : {}),
        }
      : null
  const paymentForReview =
    draftNet !== null && moneyEqual(draftNet, zeroMoney())
      ? settlement
      : canApplyPayment
        ? nextSettlement!
        : !nextAmount.trim() || moneyEqual(nextAmount, zeroMoney())
          ? settlement
          : null
  const postingSettlement =
    checkoutStep === 1 && paymentForReview ? paymentForReview : settlement
  const tenderTotal = settlementsDraftTotal(postingSettlement, true)
  const zeroNet = draftNet !== null && moneyEqual(draftNet, zeroMoney())
  const hasOnAccount = Boolean(postingSettlement.on_account.trim())
  const cashTillNeedsSelection =
    Boolean(postingSettlement.cash.trim()) && resumedTillNeedsSelection
  const cashTillSelectionMissing =
    cashTillNeedsSelection &&
    !openSessions.some((session) => session.id === settlement.cash_session_id)
  const canPost =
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
  const reviewBlockedReason = discountError
    ? "Fix the manual discount under More details to complete the sale."
    : checkoutPending
      ? "Finish the current sale action before continuing."
      : canPost
        ? null
        : !periodId || periodUnavailable
          ? "Choose an open period under More details to continue."
          : !transactionDate.canPost
            ? "Check the date under More details before continuing."
            : postingSettlement.cash.trim() && cash.isFetching
              ? "Refreshing open tills…"
              : cashTillSelectionMissing
                ? "Choose a till above to continue."
                : hasOnAccount && !partyId
                  ? "Choose a customer for the on-account payment."
                  : paymentForReview === null
                    ? "Check the amount paid, cash handed over and card reference."
                    : promotionPreview.isPending || !cartSettled
                      ? "Checking the sale total…"
                      : "Check the items and match payments to the amount due before continuing."
  const selectedTill = cash.data?.find(
    (session) => session.id === settlement.cash_session_id
  )
  const reviewPayments: Omit<SaleAppliedPayment, "id">[] = pendingPayment
    ? [...appliedPayments, pendingPayment]
    : appliedPayments
  const reviewChangeDue = reviewPayments.reduce(
    (total, payment) => addMoney(total, payment.change ?? zeroMoney()),
    zeroMoney()
  )
  const paymentReviewItems = [
    ...reviewPayments.map((payment, index) => ({
      label: `Payment ${index + 1} · ${salePaymentLabels[payment.method]}`,
      value: (
        <>
          <MoneyText value={payment.amount} />
          {payment.method === "cash"
            ? ` · ${selectedTill ? saleTillLabel(selectedTill) : settlement.cash_session_id ? "Selected till unavailable" : "No till selected"}`
            : payment.method === "card" && settlement.terminal_reference.trim()
              ? ` · ${settlement.terminal_reference.trim()}`
              : ""}
        </>
      ),
    })),
    ...(moneyPositive(reviewChangeDue)
      ? [{ label: "Change", value: <MoneyText value={reviewChangeDue} /> }]
      : []),
  ]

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
  function focusPaymentField(id: string) {
    setCheckoutStep(1)
    // The discount sits behind More details.
    if (id === "discount") setMoreDetailsOpen(true)
    setShortcutFocus(id)
  }
  useEffect(() => {
    if (!shortcutFocus || checkoutStep !== 1 || !open) return
    const frame = window.requestAnimationFrame(() => {
      document.getElementById(shortcutFocus)?.focus({ preventScroll: true })
      setShortcutFocus(null)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [shortcutFocus, checkoutStep, open])
  useSaleShortcuts({
    region: saleRegionRef,
    enabled: open && !loading && !postedSale && !checkoutPending,
    onPay: () => {
      if (lines.length > 0 && draftGross) setCheckoutStep(1)
    },
    onComplete: () => {
      if (checkoutStep === 1 && canPost) void completeSale()
    },
    onCustomer: () => focusPaymentField("sell-customer"),
    onDiscount: () => focusPaymentField("discount"),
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

  const cartReady = Boolean(lines.length > 0 && draftGross)
  // Off the cart step, the items beside it are shown but cannot be changed.
  const itemsLocked = checkoutStep !== 0 || Boolean(postedSale)
  const checkoutTitle = postedSale
    ? "Sale complete"
    : checkoutStep === 1
      ? "Review sale"
      : "New sale"
  const checkoutIcon = postedSale
    ? CheckmarkCircle02Icon
    : checkoutStep === 1
      ? Invoice01Icon
      : ShoppingCart01Icon

  // How a sale goes and its tax and warranty, in one small help at the end
  // of the search row (owner decision, 5 Dec 2026).
  const saleHelp = (
    <Popover>
      <PopoverTrigger
        openOnHover
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t("onboarding.tip.sell.title")}
          />
        }
      >
        <HugeiconsIcon icon={CircleQuestionMarkIcon} />
      </PopoverTrigger>
      <PopoverContent align="end">
        <PopoverHeader>
          <PopoverTitle>{t("onboarding.tip.sell.title")}</PopoverTitle>
          <PopoverDescription>
            {t("onboarding.tip.sell.text")}
          </PopoverDescription>
        </PopoverHeader>
        <p>
          {settings.data?.tax_applied
            ? "Tax follows the shop configuration."
            : "No tax is currently applied."}{" "}
          Warranty terms are saved with the device when the sale is completed.
        </p>
      </PopoverContent>
    </Popover>
  )

  // Entering an item by hand: one menu, or one button when the shop sells
  // only stock items (owner decision, 5 Dec 2026).
  const entryKinds: { kind: SaleEntryKind; label: string }[] = [
    ...(capabilities.device_identity
      ? [{ kind: "device" as const, label: "Device" }]
      : []),
    {
      kind: "accessory",
      label: capabilities.device_identity ? "Accessory" : "Item",
    },
    ...(servicesOn ? [{ kind: "service" as const, label: "Service" }] : []),
  ]
  const entryMenu =
    entryKinds.length === 1 ? (
      <Button
        type="button"
        variant="outline"
        aria-label="Enter an item by hand"
        aria-pressed={shownItemTab === "accessory"}
        onClick={() => openEntry("accessory")}
      >
        <HugeiconsIcon icon={Add01Icon} data-icon="inline-start" />
        Item
      </Button>
    ) : (
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="outline"
              aria-label="Enter an item by hand"
            />
          }
        >
          <HugeiconsIcon icon={Add01Icon} data-icon="inline-start" />
          Item
          <HugeiconsIcon icon={ArrowDown01Icon} data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" width="auto" className="w-44">
          {entryKinds.map(({ kind, label }) => (
            <DropdownMenuItem key={kind} onClick={() => openEntry(kind)}>
              {label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    )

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
      ...(includeNext && checkoutStep === 1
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
        cart.content.channel_id && tableService && capabilities.delivery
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
      if (sessionRuntime.getSnapshot().epoch === epoch) setResumeError(error)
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
  const holdAction = lines.length ? (
    <Button
      type="button"
      variant="outline"
      disabled={
        held.pending ||
        resumePending ||
        salePosting.isRetained() ||
        (!held.uncertain && checkoutPending) ||
        held.reloadRequired
      }
      onClick={() => void holdSale()}
    >
      {held.pending ? <Spinner data-icon="inline-start" /> : null}
      {held.uncertain
        ? "Try again"
        : tableService
          ? "Send to kitchen"
          : "Hold sale"}
    </Button>
  ) : null
  // While a sale is posting or unconfirmed the button itself says so.
  const showBlockedReason = Boolean(
    reviewBlockedReason && !salePosting.isPending && !uncertain
  )
  const checkoutFooter =
    checkoutStep === 0 ? (
      // The cart's bar (owner direction, 4 and 5 Dec 2026): the subtotal,
      // Hold, then Discard and Continue in one row.
      <div className="flex w-full flex-col gap-2">
        <RecordPanel
          variant="muted"
          padding="sm"
          spacing="tight"
          className="flex items-center justify-between"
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
          <strong className="shrink-0 text-lg font-medium tabular-nums">
            {draftGross ? <MoneyText value={draftGross} /> : "—"}
          </strong>
        </RecordPanel>
        {/* Hold (or Send to kitchen) across the cart, then Discard and
            Continue in one row (owner direction, 5 Dec 2026). */}
        {holdAction ? <div className="grid">{holdAction}</div> : null}
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            disabled={checkoutPending}
            onClick={() => setDiscardOpen(true)}
          >
            Discard
          </Button>
          <Button
            type="button"
            className="grow"
            disabled={!cartReady || checkoutPending}
            onClick={() => setCheckoutStep(1)}
          >
            Continue to payment
          </Button>
        </div>
      </div>
    ) : (
      <div
        className={cn(
          "flex w-full flex-wrap items-center justify-between gap-3",
          showBlockedReason && "py-3"
        )}
      >
        {holdAction}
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
          disabled={
            salePosting.isPending ||
            (!uncertain && (checkoutPending || !canPost))
          }
          aria-describedby={
            showBlockedReason ? "sell-review-blocked" : undefined
          }
          onClick={() => void completeSale()}
        >
          {salePosting.isPending ? (
            <>
              <Spinner data-icon="inline-start" />
              Completing…
            </>
          ) : uncertain ? (
            "Try again"
          ) : (
            "Complete sale"
          )}
        </Button>
        {showBlockedReason ? (
          <p
            id="sell-review-blocked"
            role="status"
            className="w-full text-sm text-muted-foreground"
          >
            {reviewBlockedReason}
          </p>
        ) : null}
      </div>
    )
  // Calm-flow rule 2: the posted result has one primary next action.
  const completionFooter = postedSale ? (
    <RecordAddFooter>
      <Button
        variant="outline"
        nativeButton={false}
        role="link"
        render={
          <Link
            to="/documents/$documentId"
            params={{ documentId: postedSale.id }}
          />
        }
      >
        View receipt
      </Button>
      <Button disabled={checkoutPending} onClick={onStartAnother}>
        New sale
      </Button>
    </RecordAddFooter>
  ) : null
  const completionBody = postedSale ? (
    <div className="flex flex-col gap-4">
      {moneyPositive(changeDue) ? (
        <p role="status" aria-atomic="true" className="flex flex-col gap-1">
          <span className="text-sm font-medium">Change due </span>
          <bdi dir="ltr">
            <AmountFigure>{formatMoney(changeDue)}</AmountFigure>
          </bdi>
        </p>
      ) : null}
      {/* Café orders are called out by the number the server gave (0120). */}
      {postedSale.render_document?.service ? (
        <p className="flex flex-col gap-1">
          <span className="text-sm font-medium">Order</span>
          <AmountFigure>
            {postedSale.render_document.service.order_number}
          </AmountFigure>
          <span className="text-sm text-muted-foreground">
            {orderServiceText(postedSale.render_document.service)}
          </span>
        </p>
      ) : null}
      <Alert>
        <AlertTitle>{postedSale.doc_number} is saved</AlertTitle>
        <AlertDescription>
          The sale, stock and payment were saved together. You can view or print
          the receipt, or start a new sale.
        </AlertDescription>
      </Alert>
    </div>
  ) : null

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
    if (capabilities.device_identity) {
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
   * Moves focus into the form a page scan opened, since the scan field left
   * with the cards; focus the seller put somewhere else meanwhile stays.
   */
  function focusOpenedEntry(fieldId: string) {
    setItemEntryFocusRequest({
      restore: () => {
        if (document.activeElement && document.activeElement !== document.body)
          return
        document.getElementById(fieldId)?.focus()
      },
    })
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
    <Field data-invalid={Boolean(pageScanError)}>
      <InputGroup>
        <InputGroupAddon align="inline-start">
          <HugeiconsIcon icon={BarcodeScanIcon} aria-hidden="true" />
        </InputGroupAddon>
        <InputGroupInput
          id={PAGE_SCAN_ID}
          aria-label="Search or scan"
          value={search.value}
          autoComplete="off"
          spellCheck={false}
          dir="auto"
          enterKeyHint="search"
          // Phones keep the field's own name; it is too narrow for more.
          placeholder={
            isPhone
              ? "Search or scan"
              : capabilities.device_identity
                ? "Search, or scan IMEI, serial or barcode"
                : "Search or scan barcode"
          }
          aria-invalid={Boolean(pageScanError)}
          aria-describedby={pageScanError ? "sell-page-scan-note" : undefined}
          onFocus={search.onFocus}
          onBlur={search.onBlur}
          onChange={(event) => {
            search.onChange(event)
            setPageScanError(null)
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.repeat) return
            if (pageScanPending) {
              if (event.key === "Enter") event.preventDefault()
              return
            }
            const submit = shouldSubmitKeyboardWedge({
              key: event.key,
              suffix: readKeyboardWedgeConfig().suffix,
              value: search.value,
              shiftKey: event.shiftKey,
              altKey: event.altKey,
              ctrlKey: event.ctrlKey,
              metaKey: event.metaKey,
            })
            if (event.key === "Enter" || submit) event.preventDefault()
            const text = search.value.trim()
            if (
              (submit || (event.key === "Enter" && text)) &&
              (!text || readsAsCode(text))
            )
              void scanOnPage(text)
          }}
          // Read-only, not disabled, so focus stays for the next scan.
          readOnly={pageScanPending}
          aria-busy={pageScanPending}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={pageScanPending ? "Finding item" : "Scan with camera"}
            aria-haspopup="dialog"
            aria-expanded={pageCameraOpen}
            disabled={pageScanPending}
            onClick={() => setPageCameraOpen(true)}
          >
            {pageScanPending ? (
              <Spinner aria-hidden="true" />
            ) : (
              <HugeiconsIcon icon={Camera01Icon} aria-hidden="true" />
            )}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      {pageScanError ? (
        <FieldError id="sell-page-scan-note">{pageScanError}</FieldError>
      ) : null}
      {pageCameraOpen ? (
        <IdentifierCameraScanner
          title={
            capabilities.device_identity
              ? "Scan IMEI, serial or barcode"
              : "Scan barcode"
          }
          description="Point the camera at the code on the device or box."
          onOpenChange={setPageCameraOpen}
          onScan={(code) => void scanOnPage(code)}
        />
      ) : null}
    </Field>
  )

  // Scan to fill: a scanner, the camera or a typed code and Enter finds the
  // accessory in place, with no dialog over the sale sheet.
  const accessoryBarcodeField = (
    <Field data-invalid={Boolean(barcodeScanError)}>
      <FieldLabel htmlFor="sell-barcode-scan">Scan to fill</FieldLabel>
      <InputGroup>
        <InputGroupInput
          id="sell-barcode-scan"
          value={barcodeScan}
          autoComplete="off"
          spellCheck={false}
          dir="ltr"
          enterKeyHint="search"
          placeholder={
            capabilities.device_identity ? "Accessory barcode" : "Barcode"
          }
          aria-invalid={Boolean(barcodeScanError)}
          aria-describedby="sell-barcode-scan-note"
          onChange={(event) => {
            setBarcodeScan(event.target.value)
            setBarcodeScanError(null)
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.repeat) return
            if (accessoryAddPending) {
              if (event.key === "Enter") event.preventDefault()
              return
            }
            const submit = shouldSubmitKeyboardWedge({
              key: event.key,
              suffix: readKeyboardWedgeConfig().suffix,
              value: barcodeScan,
              shiftKey: event.shiftKey,
              altKey: event.altKey,
              ctrlKey: event.ctrlKey,
              metaKey: event.metaKey,
            })
            if (event.key === "Enter" || submit) event.preventDefault()
            if (submit || (event.key === "Enter" && barcodeScan.trim()))
              void scanBarcode()
          }}
          // Read-only, not disabled, while an accessory is added so focus
          // stays in the field for the next scan.
          readOnly={barcodeScanPending || accessoryAddPending}
          aria-busy={barcodeScanPending || accessoryAddPending}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={
              barcodeScanPending
                ? capabilities.device_identity
                  ? "Finding accessory"
                  : "Finding item"
                : capabilities.device_identity
                  ? "Scan accessory barcode with camera"
                  : "Scan barcode with camera"
            }
            aria-haspopup="dialog"
            aria-expanded={barcodeCameraOpen}
            disabled={barcodeScanPending || accessoryAddPending}
            onClick={() => setBarcodeCameraOpen(true)}
          >
            {barcodeScanPending ? (
              <Spinner aria-hidden="true" />
            ) : (
              <HugeiconsIcon icon={BarcodeScanIcon} aria-hidden="true" />
            )}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      {barcodeScanError ? (
        <FieldError id="sell-barcode-scan-note">{barcodeScanError}</FieldError>
      ) : (
        <FieldDescription id="sell-barcode-scan-note">
          Scan or type the barcode and press Enter to pick the{" "}
          {capabilities.device_identity ? "accessory" : "item"}. A scanner ends
          each code with the key chosen in Settings → Printer and scanner.
        </FieldDescription>
      )}
      {barcodeCameraOpen ? (
        <IdentifierCameraScanner
          title={
            capabilities.device_identity
              ? "Scan accessory barcode"
              : "Scan barcode"
          }
          description="Point the camera at the barcode on the box."
          onOpenChange={setBarcodeCameraOpen}
          onScan={(code) => {
            setBarcodeScan(code.trim())
            void scanBarcode(code)
          }}
        />
      ) : null}
    </Field>
  )

  const resumeConfirmation = (
    <AlertDialog
      open={resumeRequest !== null}
      onOpenChange={(next) => {
        if (!next) setResumeRequest(null)
      }}
    >
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>Replace the current sale?</AlertDialogTitle>
          <AlertDialogDescription>
            The items and payment on screen will be replaced by the held sale.
            Nothing is sold yet.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep current sale</AlertDialogCancel>
          <AlertDialogAction
            disabled={checkoutPending}
            onClick={() => {
              const id = resumeRequest
              setResumeRequest(null)
              if (id) void loadHeldSale(id)
            }}
          >
            Replace and resume
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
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
          {resumeError ? (
            <>
              <ErrorAlert error={resumeError} />
              <Button
                variant="outline"
                onClick={() => {
                  setResumeError(null)
                  void heldPages.refetch()
                }}
              >
                Reload held sales
              </Button>
            </>
          ) : null}
          {resumePending ? (
            <p role="status" className="flex items-center gap-2">
              <Spinner />
              Opening held sale…
            </p>
          ) : null}
          <HeldCartsList
            booksRole={booksRole}
            tables={tableService}
            locked={checkoutPending}
            isLocked={heldActionsLocked}
            onResume={requestResume}
            activeId={held.active?.id}
            activeVersion={held.active?.version}
            onDiscarded={(id) => {
              if (id === held.active?.id) onStartAnother()
            }}
          />
        </SellPageSurface>
        {resumeConfirmation}
      </>
    )
  return (
    <>
      {resumeConfirmation}
      <SellPageSurface
        open={open}
        title={checkoutTitle}
        description={postedSale?.doc_number}
        icon={checkoutIcon}
        moreActions={
          postedSale
            ? []
            : [
                {
                  label: "Keyboard shortcuts",
                  icon: KeyboardIcon,
                  onSelect: () => setShortcutsOpen(true),
                },
              ]
        }
        actions={
          postedSale ? undefined : (
            <>
              {/* Waiting held sales stay in sight for the cashier. */}
              {checkoutStep === 0 ? (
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
              ) : null}
              {/* Opens and closes the cart; Review and Sale complete keep
                  it open, so it shows on the sale's first step only. */}
              {checkoutStep === 0 ? (
                <Toggle
                  variant="outline"
                  size="sm"
                  pressed={cartShown}
                  onPressedChange={setCartOpen}
                  aria-label={`Cart ${lines.length} ${lines.length === 1 ? "item" : "items"}`}
                >
                  <HugeiconsIcon
                    icon={ShoppingCart01Icon}
                    data-icon="inline-start"
                  />
                  {/* The space makes the visible text "Cart 0", part of
                      the spoken name, as the gap alone does not. */}
                  Cart <Badge variant="secondary">{lines.length}</Badge>
                </Toggle>
              ) : null}
            </>
          )
        }
        body="fill"
        pending={checkoutPending}
      >
        <SellSalePanes
          frameRef={attachSaleRegion}
          wide={wide}
          cartShown={cartShown}
          itemsKey={JSON.stringify(catalogView)}
          top={
            <>
              {promotionReviewRequired ? (
                <Alert>
                  <AlertTitle>Promotion changed. Check the total.</AlertTitle>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={
                      promotionPreview.isFetching ||
                      !promotionPreview.data?.token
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
                <Alert>
                  <AlertTitle>Separate replacement sale</AlertTitle>
                  <AlertDescription>
                    This is a new replacement sale. Record any return
                    separately; completing this sale does not cancel the
                    original.
                  </AlertDescription>
                </Alert>
              ) : null}
              {held.error || heldPostingConflict || resumeError ? (
                <Alert variant="warning" layout="stacked">
                  <AlertTitle>
                    {heldPostingConflict || heldCartConflict(held.error)
                      ? "This held sale changed or is no longer open."
                      : held.uncertain
                        ? "We couldn't confirm this sale was held"
                        : "Held sale needs attention"}
                  </AlertTitle>
                  <AlertDescription>
                    {held.uncertain
                      ? UNCERTAIN_OUTCOME_MESSAGE
                      : held.reloadRequired
                        ? "Your changes are still here. Reload the held sale before checking payment."
                        : resumeError instanceof Error
                          ? resumeError.message
                          : held.error instanceof Error
                            ? held.error.message
                            : "Reload the held sale before continuing."}
                  </AlertDescription>
                  {held.active &&
                  (held.reloadRequired || heldPostingConflict) ? (
                    <Button
                      variant="outline"
                      disabled={checkoutPending}
                      onClick={() => requestResume(held.active!.id)}
                    >
                      Reload
                    </Button>
                  ) : null}
                </Alert>
              ) : null}
              {held.active && checkoutStep === 1 && !postedSale ? (
                <p role="status" className="text-sm text-muted-foreground">
                  Resumed sale — review payment and till before continuing.
                </p>
              ) : null}
            </>
          }
          items={
            <div className="flex min-w-0 flex-col gap-4">
              {checkoutStep === 0 || wide ? (
                <fieldset
                  disabled={
                    held.pending ||
                    held.uncertain ||
                    resumePending ||
                    itemsLocked
                  }
                  // Beside the cart the items stay in sight through Review and
                  // Sale complete, but out of reach, so the sale cannot change
                  // under its payment.
                  inert={itemsLocked}
                  ref={itemEntryRef}
                  aria-label="Add sale items"
                  className={cn(
                    "flex min-w-0 flex-col gap-4",
                    itemsLocked && "opacity-60"
                  )}
                >
                  <RecordPanel
                    aria-labelledby="sell-add-heading"
                    render={<section />}
                    variant="plain"
                    // Clipped without becoming a scroller, so its controls
                    // can pin to the items pane.
                    className="w-full min-w-0 overflow-clip"
                  >
                    <SellItemsPin
                      revealHead={Boolean(pageScanError)}
                      head={
                        <>
                          <SectionTitle
                            id="sell-add-heading"
                            className="sr-only"
                          >
                            Add an item
                          </SectionTitle>
                          {/* Row 1: Back from a form, the search-or-scan
                          field, + Item and the help (owner decision, 5 Dec
                          2026). */}
                          <div className="flex min-w-0 items-start gap-2">
                            {entry ? (
                              <Button
                                type="button"
                                variant="ghost"
                                onClick={() => openEntry(null)}
                              >
                                <HugeiconsIcon
                                  icon={ArrowLeft01Icon}
                                  data-icon="inline-start"
                                  className="rtl:rotate-180"
                                />
                                Back
                              </Button>
                            ) : null}
                            {pageFieldShown ? (
                              // Part of the page body: arrival puts focus here.
                              <div data-sell-body="" className="min-w-0 flex-1">
                                {pageScanField}
                              </div>
                            ) : (
                              <div className="flex-1" />
                            )}
                            {entryMenu}
                            {saleHelp}
                          </div>
                          {/* With the cart open beside the items the line is only
                          heard, since the cart shows it; showing it would push
                          the cards down. */}
                          <p
                            role="status"
                            className={cn(
                              "text-xs font-medium text-muted-foreground not-empty:pt-2",
                              wide && cartShown && "sr-only"
                            )}
                          >
                            {addedItemMessage}
                          </p>
                        </>
                      }
                    >
                      {/* Row 2: the sections, then Filter, Sort and View. */}
                      <DatabaseBar>
                        <SellSectionTabs
                          // With a form open no section is shown, so its tab
                          // goes back to the section rather than opening its
                          // menu.
                          value={entry ? undefined : sectionTab}
                          sections={sellSections}
                          keys={hasQuickKeys}
                          services={servicesOn}
                          canEdit={canEditCatalog}
                          onChange={(section) => {
                            openEntry(null)
                            if (section !== catalogView.section)
                              // A new section starts with its own brands;
                              // Keys drops a search, which only cards use.
                              changeCatalogView({
                                section,
                                brand: undefined,
                                ...(section === KEYS_SECTION
                                  ? { q: undefined }
                                  : {}),
                              })
                          }}
                        />
                        {catalogShown ? (
                          <SellCatalogTools
                            view={browsedView}
                            sectionItems={browsedSection}
                            onChange={changeCatalogView}
                          />
                        ) : null}
                        {pageFieldShown ? viewMenu : null}
                      </DatabaseBar>
                      {/* Row 3: the count and the section's brands. */}
                      {catalogShown ? (
                        <SellCatalogBrands
                          view={browsedView}
                          sectionItems={browsedSection}
                          shown={browsedProducts}
                          onChange={changeCatalogView}
                        />
                      ) : null}
                    </SellItemsPin>
                    <div className="flex min-w-0 flex-col gap-4">
                      {addons?.place === "page" ? (
                        <SellAddonPanel
                          id="sell-addons-page"
                          title={addons.title}
                          basePrice={addons.basePrice}
                          groups={addons.groups}
                          draft={addons.draft}
                          onDraftChange={changeAddonDraft}
                          autoFocus={!addons.focused}
                          onFocused={markAddonsFocused}
                          withQuantity={addons.withQuantity}
                          message={addons.message}
                          onCancel={() => showAddons(null)}
                          onConfirm={(options, quantity) =>
                            confirmAddons(addons, options, quantity)
                          }
                        />
                      ) : null}
                      {shownItemTab === "keys" && !catalogShown ? (
                        <section
                          aria-label="Quick keys"
                          data-sell-body=""
                          className={ENTRY_BODY}
                        >
                          <SellQuickKeys
                            pages={quickKeyPages}
                            items={itemsById}
                            titles={itemTitles}
                            inSale={itemCounts.inSale}
                            plain={itemCounts.plain}
                            addons={cardAddons}
                            isAvailable={quickKeyAvailable}
                            isSoldOut={quickKeySoldOut}
                            busy={quickKeysBusy > 0}
                            error={quickKeyError}
                            openId={
                              addons?.place === "card" ? addons.cardId : null
                            }
                            layout={sellView}
                            renderPanel={keyAddonPanel}
                            onAdd={onAddQuickKey}
                            onStep={onStepQuickKey}
                            onAddons={onKeyAddons}
                          />
                        </section>
                      ) : null}
                      {catalogShown ? (
                        <section
                          aria-label="Browse items"
                          data-sell-body=""
                          className={ENTRY_BODY}
                        >
                          <div className="flex min-w-0 flex-col gap-4">
                            {quickKeyError ? (
                              <FieldError>{quickKeyError}</FieldError>
                            ) : null}
                            {browsedItems.length ? (
                              <SellCatalogGrid
                                label={catalogSectionName(
                                  sellSections.sections,
                                  browsedView.section
                                )}
                                items={browsedItems}
                                chosen={chosenSizes}
                                inSale={catalogCounts.inSale}
                                plain={catalogCounts.plain}
                                busy={quickKeysBusy > 0}
                                layout={sellView}
                                addons={cardAddons}
                                openProduct={
                                  addons?.place === "card"
                                    ? addons.cardId
                                    : null
                                }
                                renderPanel={cardAddonPanel}
                                onChoose={chooseSize}
                                onAdd={onPickCatalogItem}
                                onStep={onStepCatalogItem}
                                onAddons={onCardAddons}
                              />
                            ) : emptySection ? (
                              <SellEmptySection
                                sectionId={emptySection.id}
                                name={emptySection.name}
                                items={variants.data ?? []}
                                canEdit={canEditCatalog}
                              />
                            ) : (
                              <p className="text-sm text-muted-foreground">
                                {variants.isPending
                                  ? "Loading items…"
                                  : "No items match. Clear a filter to see more."}
                              </p>
                            )}
                          </div>
                        </section>
                      ) : null}
                      {shownItemTab === "device" ? (
                        <section
                          aria-label="Enter a device"
                          data-sell-body=""
                          className={ENTRY_BODY}
                        >
                          <FieldGroup density="form">
                            <Field>
                              <FieldLabel htmlFor="imei-lookup">
                                IMEI or serial
                              </FieldLabel>
                              <InputGroup>
                                <InputGroupInput
                                  id="imei-lookup"
                                  placeholder="Scan or type IMEI or serial number"
                                  value={lookup}
                                  onChange={(event) => {
                                    setLookup(event.target.value)
                                    setLookupError(null)
                                  }}
                                  readOnly={deviceAddPending}
                                  aria-busy={deviceAddPending}
                                  autoComplete="off"
                                  onKeyDown={(event) => {
                                    if (
                                      !event.nativeEvent.isComposing &&
                                      !event.repeat &&
                                      shouldSubmitKeyboardWedge({
                                        key: event.key,
                                        suffix:
                                          readKeyboardWedgeConfig().suffix,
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
                                    onClick={() =>
                                      setIdentifierScannerOpen(true)
                                    }
                                  >
                                    <HugeiconsIcon
                                      icon={BarcodeScanIcon}
                                      aria-hidden="true"
                                    />
                                  </InputGroupButton>
                                </InputGroupAddon>
                              </InputGroup>
                            </Field>
                            <SaleDeviceFinder
                              identifier={lookup}
                              existingDeviceIds={cartDeviceIds(lines)}
                              disabled={deviceAddPending}
                              item={deviceUnitsOf}
                              onShowAll={() => setEntry({ kind: "device" })}
                              onPick={(device) => {
                                setLookup(deviceLookupCode(device))
                                setLookupError(null)
                                setAddedItemMessage("")
                                // The price is the next thing to fill.
                                focusItemEntryField("device-price")
                              }}
                            />
                            <DeviceSalePreview
                              identifier={lookup}
                              canViewSuppliers={booksRole}
                              onChange={
                                deviceAddPending
                                  ? undefined
                                  : () => {
                                      setLookup("")
                                      setLookupError(null)
                                    }
                              }
                            />
                            <Field>
                              <FieldLabel htmlFor="device-price">
                                Unit price ({shopCurrency()})
                              </FieldLabel>
                              <Input
                                id="device-price"
                                placeholder="0.00"
                                value={price}
                                onChange={(event) =>
                                  setPrice(event.target.value)
                                }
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
                            <HugeiconsIcon
                              icon={Add01Icon}
                              data-icon="inline-start"
                              aria-hidden="true"
                            />
                            Add device
                          </Button>
                          <div aria-live="polite">
                            {lookupError ? (
                              <p
                                role="alert"
                                className="text-sm text-destructive"
                              >
                                {lookupError}
                              </p>
                            ) : null}
                          </div>
                        </section>
                      ) : null}
                      {shownItemTab === "accessory" ? (
                        <section
                          aria-label={
                            capabilities.device_identity
                              ? "Enter an accessory"
                              : "Enter an item"
                          }
                          data-sell-body=""
                          className={ENTRY_BODY}
                        >
                          <FieldGroup density="form-compact">
                            {accessoryBarcodeField}
                            <SaleAccessoryFinder
                              choices={accessoryChoices}
                              status={variants.status}
                              selectedId={accessoryId}
                              disabled={accessoryAddPending}
                              onPick={(id) => selectAccessory(id, true)}
                              onRetry={retryAccessoryVariants}
                            />
                            {accessoryId &&
                            selectedAccessoryPacks.length > 0 ? (
                              <Field>
                                <FieldLabel htmlFor="sell-accessory-unit">
                                  Unit
                                </FieldLabel>
                                <AppSelect
                                  id="sell-accessory-unit"
                                  value={accessoryPackId}
                                  onChange={selectAccessoryUnit}
                                  placeholder={
                                    selectedAccessoryProfile?.base_unit_symbol
                                      ? `Single unit (${selectedAccessoryProfile.base_unit_symbol})`
                                      : "Single unit"
                                  }
                                  disabled={accessoryAddPending}

                                  options={[
                                    {
                                      value: "",
                                      label:
                                        selectedAccessoryProfile?.base_unit_symbol
                                          ? `Single unit (${selectedAccessoryProfile.base_unit_symbol})`
                                          : "Single unit",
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
                                    . The stock quantity is checked before the
                                    item is added.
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
                            {accessoryId ? (
                              <>
                                <FieldDescription role="status">
                                  Next, check the quantity and price, then
                                  choose Add accessory.
                                </FieldDescription>
                                <div className="grid gap-4 md:grid-cols-2">
                                  <Field>
                                    <FieldLabel htmlFor="acc-qty">
                                      Quantity
                                      {selectedAccessoryPack
                                        ? ` (${selectedAccessoryPack.symbol})`
                                        : selectedAccessoryVariant?.base_unit_symbol
                                          ? ` (${selectedAccessoryVariant.base_unit_symbol})`
                                          : ""}
                                    </FieldLabel>
                                    <QuantityStepper
                                      id="acc-qty"
                                      label={
                                        accessoryChoices.find(
                                          (choice) => choice.id === accessoryId
                                        )?.title ?? "accessory"
                                      }
                                      aria-invalid={Boolean(
                                        accessoryQuantityError
                                      )}
                                      aria-describedby={
                                        accessoryQuantityError
                                          ? "sell-accessory-quantity-error"
                                          : undefined
                                      }
                                      value={accessoryQty}
                                      onValueChange={(quantity) => {
                                        setAccessoryQty(quantity)
                                        setAccessoryConversion(null)
                                        setAccessoryQuantityError(null)
                                        setAccessoryPriceError(null)
                                      }}
                                      readOnly={accessoryAddPending}
                                      onKeyDown={(event) =>
                                        addOnEnter(event, addAccessory)
                                      }
                                    />
                                  </Field>
                                  <Field>
                                    <FieldLabel htmlFor="acc-price">
                                      Unit price ({shopCurrency()})
                                      {selectedAccessoryPack
                                        ? ` per ${selectedAccessoryPack.symbol}`
                                        : ""}
                                    </FieldLabel>
                                    <Input
                                      id="acc-price"
                                      aria-invalid={Boolean(
                                        accessoryPriceError
                                      )}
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
                                      readOnly={accessoryAddPending}
                                      aria-busy={accessoryAddPending}
                                      onKeyDown={(event) =>
                                        addOnEnter(event, addAccessory)
                                      }
                                      inputMode="decimal"
                                      autoComplete="off"
                                      placeholder="0.00"
                                    />
                                    {!accessoryPricingError ? (
                                      <FieldDescription>
                                        {selectedAccessoryPack
                                          ? "Enter price for selected transaction unit."
                                          : accessoryPricingPending
                                            ? "Loading saved price…"
                                            : accessoryPriceSource?.price
                                              ? `${accessoryPriceSource.source_label}: ${shopCurrency()} ${accessoryPriceSource.price}`
                                              : accessoryPriceSource
                                                ? "No saved price. Enter the selling price."
                                                : "Loading saved price…"}
                                      </FieldDescription>
                                    ) : null}
                                    {accessoryCost ? (
                                      <FieldDescription>
                                        Cost price {formatMoney(accessoryCost)}
                                      </FieldDescription>
                                    ) : null}
                                  </Field>
                                </div>
                              </>
                            ) : null}
                          </FieldGroup>
                          {accessoryId ? (
                            <Button
                              size="lg"
                              type="button"
                              className="mt-2 w-full"
                              disabled={
                                accessoryPricingPending ||
                                accessoryAddPending ||
                                cartEditPending ||
                                Boolean(accessoryPricingError) ||
                                !accessoryPriceSource ||
                                !accessoryPrice.trim()
                              }
                              onClick={() => void addAccessory()}
                            >
                              <HugeiconsIcon
                                icon={Add01Icon}
                                data-icon="inline-start"
                                aria-hidden="true"
                              />
                              Add accessory
                            </Button>
                          ) : null}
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
                                    Reload saved price
                                  </Button>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        </section>
                      ) : null}
                      {shownItemTab === "service" ? (
                        <section
                          aria-label="Enter a service"
                          data-sell-body=""
                          className={ENTRY_BODY}
                        >
                          <FieldGroup density="form">
                            <Field>
                              <FieldLabel htmlFor="sell-svc">
                                Service
                              </FieldLabel>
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
                                clearLabel={
                                  serviceId ? "Clear service" : undefined
                                }
                                options={serviceOptions}
                                disabled={
                                  serviceAddPending ||
                                  services.isError ||
                                  (services.isSuccess &&
                                    serviceOptions.length === 0)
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
                              <FieldLabel htmlFor="svc-price">
                                Fee ({shopCurrency()})
                              </FieldLabel>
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
                                disabled={!serviceId}
                                readOnly={serviceAddPending}
                                aria-busy={serviceAddPending}
                                onKeyDown={(event) =>
                                  addOnEnter(event, addService)
                                }
                                inputMode="decimal"
                                autoComplete="off"
                                placeholder="0.00"
                              />
                              {serviceId && !servicePricingError ? (
                                <FieldDescription>
                                  {servicePricingPending
                                    ? "Loading saved fee…"
                                    : servicePriceSource?.price
                                      ? `${servicePriceSource.source_label}: ${shopCurrency()} ${servicePriceSource.price}`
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
                            <HugeiconsIcon
                              icon={Add01Icon}
                              data-icon="inline-start"
                              aria-hidden="true"
                            />
                            Add service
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
                                    Reload saved price
                                  </Button>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        </section>
                      ) : null}
                    </div>
                  </RecordPanel>
                </fieldset>
              ) : null}
              {identifierScannerOpen ? (
                <IdentifierCameraScanner
                  onOpenChange={setIdentifierScannerOpen}
                  onScan={acceptScannedIdentifier}
                />
              ) : null}
            </div>
          }
          cart={
            <div className="flex min-w-0 flex-col gap-4">
              {checkoutStep === 0 && tableService ? (
                <div className="flex min-w-0 flex-col gap-3">
                  {/* Dine in, Takeaway, Delivery as tiles, icon over word
                      (owner direction, 5 Dec 2026). */}
                  <SegmentedChoice
                    label="Order"
                    size="tile"
                    fill
                    value={orderType}
                    options={orderTypes.map((type) => ({
                      value: type,
                      text: ORDER_TYPE_LABELS[type],
                      icon: ORDER_TYPE_ICONS[type],
                      disabled: held.pending || resumePending,
                    }))}
                    onValueChange={(value) => {
                      const next = orderTypes.find((type) => type === value)
                      if (!next) return
                      if (next !== "delivery") switchChannel(null)
                      setOrderType(next)
                    }}
                  />
                  {orderType === "delivery" && channelsOffered.length ? (
                    <Field>
                      <FieldLabel htmlFor="sell-channel">
                        Delivered by
                      </FieldLabel>
                      <AppSelect
                        id="sell-channel"
                        value={saleChannel?.id ?? ""}
                        placeholder="Choose"
                        clearLabel="No app"
                        disabled={held.pending || resumePending}
                        options={channelsOffered.map((channel) => ({
                          value: channel.id,
                          label: channel.name,
                        }))}
                        onChange={(value) =>
                          switchChannel(
                            channelsOffered.find(
                              (channel) => channel.id === value
                            ) ?? null
                          )
                        }
                      />
                    </Field>
                  ) : null}
                  {orderType === "dine_in" || tableLabel ? (
                    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_8rem] items-end gap-3">
                      <Field className="min-w-0">
                        <FieldLabel htmlFor="sell-table-label">
                          Table
                        </FieldLabel>
                        <SellTablePicker
                          id="sell-table-label"
                          value={tableLabel}
                          disabled={held.pending || resumePending}
                          openOrders={openTableOrders}
                          onOpen={() => void heldPages.refetch()}
                          onChange={setTableLabel}
                        />
                      </Field>
                      {orderType === "dine_in" ? (
                        <Field>
                          <FieldLabel id="sell-guests-label">Guests</FieldLabel>
                          <CountStepper
                            label="Guests"
                            counts
                            size="field"
                            removes={false}
                            min={0}
                            count={guests || "–"}
                            disabled={held.pending || resumePending}
                            onStep={(direction) =>
                              setGuests((current) => {
                                const next = (Number(current) || 0) + direction
                                return next < 1
                                  ? ""
                                  : String(Math.min(next, MAX_SALE_GUESTS))
                              })
                            }
                          />
                        </Field>
                      ) : null}
                    </div>
                  ) : null}
                  {kitchenSent.length ? (
                    <Button
                      type="button"
                      variant="ghost"
                      className="self-start"
                      disabled={held.pending || resumePending}
                      onClick={() =>
                        void printKitchenTicket({
                          changes: kitchenTicketChanges([], kitchenSent),
                          tableLabel,
                          orderType,
                          title: "Kitchen · reprint",
                          customerName: partyId
                            ? customerOptions.find(
                                (customer) => customer.value === partyId
                              )?.label
                            : undefined,
                        })
                      }
                    >
                      Reprint ticket
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {checkoutStep === 0 && partyId ? (
                <div className="flex min-w-0 items-center justify-between gap-3">
                  <p className="min-w-0 truncate text-sm">
                    <span className="text-muted-foreground">Selling to </span>
                    <bdi className="font-medium">
                      {customerOptions.find(
                        (customer) => customer.value === partyId
                      )?.label ?? "the chosen customer"}
                    </bdi>
                  </p>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={checkoutPending || pendingPartyId !== null}
                    onClick={() => void changeCustomer("")}
                  >
                    Remove customer
                  </Button>
                </div>
              ) : null}
              <fieldset
                // A cart line saving on its own keeps its fields, and the
                // seller's focus; everything else waits on checkoutPending.
                disabled={checkoutPending && !cartEditPending}
                className="min-w-0"
              >
                {postedSale ? (
                  completionBody
                ) : checkoutStep === 0 ? (
                  <section
                    aria-labelledby="sale-cart-heading"
                    className="flex min-w-0 flex-col gap-4"
                  >
                    <div className="flex items-center gap-2">
                      <SectionTitle id="sale-cart-heading">
                        Your cart
                      </SectionTitle>
                    </div>
                    {lines.length === 0 ? (
                      <Empty variant="compact">
                        <EmptyHeader>
                          <EmptyTitle>No items yet</EmptyTitle>
                        </EmptyHeader>
                      </Empty>
                    ) : (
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
                        devicesShown={capabilities.device_identity}
                        onSaveNote={tableService ? saveLineNote : undefined}
                        onNoteInvalid={
                          tableService ? markNoteInvalid : undefined
                        }
                        images={variantImages}
                        addonItems={addonItems}
                        addonsOpenKey={
                          addons?.place === "line"
                            ? (addons.lineKey ?? null)
                            : null
                        }
                        addonPanel={lineAddonPanel()}
                        onAddons={onLineAddons}
                      />
                    )}
                  </section>
                ) : null}
                {checkoutStep === 1 && !postedSale ? (
                  <section className="flex flex-col gap-4">
                    {!attemptedReview ? (
                      <PostingDateNotice date={transactionDate} />
                    ) : null}
                    {uncertain ? (
                      <Alert variant="warning">
                        <AlertTitle>
                          We couldn’t confirm the sale was saved
                        </AlertTitle>
                        <AlertDescription>
                          The sale may already be saved. Keep this review open
                          and try again to get its receipt — it won’t be saved
                          twice. Items and payment stay locked until the result
                          is confirmed.
                        </AlertDescription>
                      </Alert>
                    ) : null}
                    <header className="flex flex-col gap-1">
                      <SectionTitle>Payment</SectionTitle>
                      <p className="text-sm text-muted-foreground">
                        Payments must add up to the total. For card payments
                        enter the terminal reference, never the card number.
                      </p>
                    </header>
                    {tableService ? (
                      <SaleChargeFields
                        itemsNet={itemsNet}
                        serviceChargePercent={
                          serviceChargeOffered ? shopServiceChargePercent : null
                        }
                        serviceChargeOn={!serviceChargeRemoved}
                        onServiceChargeChange={(on) =>
                          setServiceChargeRemoved(!on)
                        }
                        serviceCharge={chargeAmounts?.serviceCharge ?? null}
                        tip={tip}
                        onTipChange={setTip}
                        tipError={tipError}
                        disabled={checkoutPending || uncertain}
                      />
                    ) : null}
                    <div className="flex items-center justify-between gap-4 border-b pb-3 text-lg font-medium">
                      <span>Amount due</span>
                      {draftNet ? (
                        <MoneyText value={draftNet} />
                      ) : discountError ? (
                        "Fix the manual discount."
                      ) : tipError ? (
                        "Fix the tip."
                      ) : (
                        "Checking total…"
                      )}
                    </div>

                    <FieldGroup density="form-compact">
                      <div className="flex min-w-0 flex-col gap-2">
                        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
                          <div className="min-w-0 flex-1">
                            <CustomerCombobox
                              id="sell-customer"
                              value={(pendingPartyId ?? partyId) || null}
                              onChange={(value) =>
                                void changeCustomer(value ?? "")
                              }
                              placeholder="Optional unless on account"
                              parties={parties.data ?? []}
                              disabled={
                                pendingPartyId !== null || checkoutPending
                              }
                              canAdd={can(user, "party_write")}
                            />
                          </div>
                          <SaleCustomerBalance
                            partyId={pendingPartyId ?? partyId}
                          />
                        </div>
                        <FieldDescription>
                          {pendingPartyId !== null
                            ? "Refreshing customer pricing…"
                            : "Changing the customer refreshes saved prices. Prices you changed stay and may need confirmation."}
                        </FieldDescription>
                        {lines.some((line) => line.price_needs_confirmation) ? (
                          <Alert
                            variant="warning"
                            layout="stacked"
                            className="mt-2"
                          >
                            <AlertTitle>Price needs confirmation</AlertTitle>
                            <AlertDescription>
                              Check prices you changed or entered when no saved
                              price was available. Confirm each amount before
                              completing the sale.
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
                                  Confirm {line.label} at {shopCurrency()}{" "}
                                  {line.unit_price}
                                </Button>
                              ))}
                          </Alert>
                        ) : null}
                      </div>
                    </FieldGroup>
                    {savedTillUnavailable && cashTillSelectionMissing ? (
                      <Alert variant="warning">
                        <AlertTitle>Choose an open till</AlertTitle>
                        <AlertDescription>
                          The saved till is closed or unavailable. Choose an
                          open till, or replace the cash payment.
                        </AlertDescription>
                      </Alert>
                    ) : null}
                    {zeroNet ? (
                      <p className="text-sm text-foreground/80">
                        Discount covers the full sale. No payment is needed.
                      </p>
                    ) : null}
                    {tableService &&
                    draftNet &&
                    remainingBalance &&
                    moneyPositive(remainingBalance) ? (
                      <SaleSplitBill
                        key={`${draftNet}:${lines.map((line) => line.key).join(",")}`}
                        amountDue={draftNet}
                        remaining={remainingBalance}
                        lines={lines}
                        guests={
                          orderType === "dine_in"
                            ? parseSaleGuests(guests)
                            : null
                        }
                        onUse={setNextPaymentAmount}
                        disabled={checkoutPending || uncertain}
                      />
                    ) : null}
                    {!zeroNet || appliedPayments.length > 0 ? (
                      <SalePaymentFields
                        totalError={discountError}
                        value={settlement}
                        onChange={(next) => {
                          if (
                            next.cash_session_id !== settlement.cash_session_id
                          )
                            markTillTouched()
                          setSettlement(next)
                        }}
                        method={paymentMethod}
                        onMethodChange={(method) => {
                          setPaymentMethod(method)
                          setNextPaymentAmount(null)
                          setCashReceived("")
                        }}
                        amount={nextAmount}
                        onAmountChange={setNextPaymentAmount}
                        remaining={remainingBalance}
                        canApply={canApplyPayment}
                        onApply={applyNextPayment}
                        appliedPayments={appliedPayments}
                        onRemove={removePayment}
                        received={cashReceived}
                        onReceivedChange={setCashReceived}
                        sessions={cash.data ?? []}
                        requireTillSelection={
                          resumedTillNeedsSelection &&
                          Boolean(postingSettlement.cash.trim())
                        }
                      />
                    ) : null}
                    <Collapsible
                      open={moreDetailsExpanded}
                      onOpenChange={setMoreDetailsOpen}
                    >
                      <div className="flex flex-wrap items-center gap-x-2">
                        <CollapsibleTrigger
                          render={
                            <Button type="button" variant="ghost" size="sm" />
                          }
                        >
                          More details
                        </CollapsibleTrigger>
                        {!moreDetailsExpanded ? (
                          <span className="text-sm text-muted-foreground">
                            {moreDetailsSummary}
                          </span>
                        ) : null}
                      </div>
                      <CollapsibleContent className="mt-3">
                        <RecordFieldSection title="Sale details">
                          {capabilities.warranties ? (
                            <RecordFieldRow
                              label="Warranty terms"
                              htmlFor="sell-warranty"
                            >
                              <AppSelect
                                id="sell-warranty"
                                value={warrantyId}
                                onChange={setWarrantyId}
                                placeholder="Default warranty terms"
                                options={(warranties.data ?? []).map(
                                  (policy) => ({
                                    value: policy.id,
                                    label: policy.name,
                                  })
                                )}
                              />
                              <FieldDescription>
                                Saved with the sale.
                              </FieldDescription>
                            </RecordFieldRow>
                          ) : null}
                          <RecordFieldRow
                            label="Manual discount"
                            htmlFor="discount"
                            invalid={Boolean(discountError)}
                          >
                            <Input
                              id="discount"
                              inputMode="decimal"
                              aria-invalid={Boolean(discountError)}
                              aria-describedby={
                                discountError
                                  ? "sell-discount-error"
                                  : undefined
                              }
                              value={discount}
                              onChange={(event) =>
                                setDiscount(event.target.value)
                              }
                              autoComplete="off"
                            />
                            <FieldDescription>
                              {!promotionRunning
                                ? "A manual discount replaces automatic promotions."
                                : canOverridePrice
                                  ? "A promotion applies. A manual discount replaces it."
                                  : "A promotion applies, so you can't add a manual discount."}
                            </FieldDescription>
                            {discountError ? (
                              <FieldError id="sell-discount-error">
                                {discountError}
                              </FieldError>
                            ) : null}
                          </RecordFieldRow>
                          {discountReasonShown ? (
                            <RecordFieldRow
                              label="Promotion replacement reason"
                              htmlFor="manual-discount-reason"
                            >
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
                                Required to replace the promotion.
                              </FieldDescription>
                            </RecordFieldRow>
                          ) : null}
                          {hasOnAccount && user?.role === "owner" ? (
                            <RecordFieldRow
                              label="Reason for extra credit"
                              htmlFor="sale-credit-override"
                            >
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
                                Leave blank normally. Needed only when the owner
                                allows an on-account sale above the customer’s
                                limit.
                              </FieldDescription>
                            </RecordFieldRow>
                          ) : null}
                        </RecordFieldSection>
                        <div className="mt-4">
                          <PostingDateFields
                            date={transactionDate}
                            idPrefix="sell"
                            pending={checkoutPending}
                          />
                        </div>
                        <div className="mt-4">
                          <RecordFieldSection title="Other details">
                            <RecordFieldRow
                              label="Accounting period"
                              htmlFor="sell-period"
                            >
                              <AppSelect
                                id="sell-period"
                                value={periodUnavailable ? "" : periodId}
                                onChange={(value) => {
                                  markPeriodTouched()
                                  setReviewPeriodLabel(undefined)
                                  setPeriodId(value)
                                }}
                                placeholder="Open period"
                                options={openPeriodOptions}
                              />
                              {periodUnavailable ? (
                                <FieldDescription>
                                  {reviewPeriodLabel
                                    ? `Chosen accounting period: ${reviewPeriodLabel}. It is unavailable; choose another period to continue.`
                                    : "The chosen accounting period is no longer open; choose another period to continue."}
                                </FieldDescription>
                              ) : null}
                            </RecordFieldRow>
                            <RecordFieldRow label="Memo" htmlFor="sale-memo">
                              <Input
                                id="sale-memo"
                                value={memo}
                                onChange={(event) =>
                                  setMemo(event.target.value)
                                }
                                maxLength={500}
                                autoComplete="off"
                              />
                            </RecordFieldRow>
                          </RecordFieldSection>
                        </div>
                      </CollapsibleContent>
                    </Collapsible>
                    <PostingReview
                      items={
                        attemptedReview ?? [
                          {
                            label: "Date",
                            value: transactionDate.reviewDate,
                          },
                          {
                            label: "Accounting period",
                            value:
                              openPeriodOptions.find(
                                (period) => period.value === periodId
                              )?.label ??
                              reviewPeriodLabel ??
                              "Not chosen",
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
                              ): line is Extract<
                                CartLine,
                                { kind: "accessory" }
                              > =>
                                line.kind === "accessory" &&
                                Boolean(line.conversion)
                            )
                            .map((line) => ({
                              label: `Conversion · ${line.label}`,
                              value: `${line.conversion!.transaction_quantity} ${line.transaction_unit_symbol} → ${line.conversion!.stock_quantity} ${line.base_unit_symbol ?? "stock"}`,
                            })),
                          {
                            label: "Subtotal",
                            value: draftGross ? (
                              <MoneyText value={draftGross} />
                            ) : (
                              "—"
                            ),
                          },
                          ...(chargeAmounts?.serviceCharge
                            ? [
                                {
                                  label: `Service charge ${plainPercent(shopServiceChargePercent ?? "")}%`,
                                  value: (
                                    <MoneyText
                                      value={chargeAmounts.serviceCharge}
                                    />
                                  ),
                                },
                              ]
                            : []),
                          ...(chargeAmounts?.tip
                            ? [
                                {
                                  label: "Tip",
                                  value: (
                                    <MoneyText value={chargeAmounts.tip} />
                                  ),
                                },
                              ]
                            : []),
                          {
                            label: "Total",
                            value: draftNet ? (
                              <MoneyText value={draftNet} />
                            ) : (
                              "—"
                            ),
                          },
                          {
                            label: "Payment total",
                            value: tenderTotal ? (
                              <MoneyText value={tenderTotal} />
                            ) : (
                              "Check the payment amounts"
                            ),
                          },
                          ...paymentReviewItems,
                          {
                            label: "Payment matches total",
                            value:
                              draftNet &&
                              tenderTotal &&
                              moneyEqual(draftNet, tenderTotal) ? (
                                <Badge variant="secondary">Yes</Badge>
                              ) : (
                                <Badge variant="outline">Not yet</Badge>
                              ),
                          },
                        ]
                      }
                      warning={
                        !attemptedReview && !canPost ? (
                          <p className="text-sm text-muted-foreground">
                            {!periodId
                              ? "Choose an open accounting period before completing the sale. "
                              : null}
                            {lines.length === 0
                              ? "Add at least one line before completing the sale. "
                              : null}
                            {draftNet &&
                            tenderTotal &&
                            !moneyEqual(draftNet, tenderTotal)
                              ? "Payment must match the total. "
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
                    !heldPostingConflict &&
                    salePosting.error ? (
                      <ErrorAlert error={salePosting.error} />
                    ) : null}
                    <p className="text-xs text-muted-foreground">
                      If the connection drops, keep this sale open and try again
                      — it won’t be saved twice.
                    </p>
                  </section>
                ) : null}
              </fieldset>
            </div>
          }
          cartBar={completionFooter ?? checkoutFooter}
        />
      </SellPageSurface>
      <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Sale keyboard shortcuts</DialogTitle>
            <DialogDescription>
              Shortcuts pause while editing a field or using another dialog.
            </DialogDescription>
          </DialogHeader>
          <ul className="flex flex-col gap-3">
            {[
              ["P", "Go to payment"],
              ["Enter", "Complete sale"],
              ["C", "Focus customer"],
              ["D", "Focus discount"],
              ["H", tableService ? "Send to kitchen" : "Hold sale"],
              ["N", "New sale (outside this panel)"],
            ].map(([key, label]) => (
              <li
                key={key}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <span>{label}</span>
                <KbdGroup>
                  <Kbd>Alt</Kbd>
                  <Kbd>{key}</Kbd>
                </KbdGroup>
              </li>
            ))}
            <li className="flex items-center justify-between gap-2">
              <span>Show shortcuts</span>
              <Kbd>?</Kbd>
            </li>
          </ul>
        </DialogContent>
      </Dialog>
      <AlertDialog open={discardOpen} onOpenChange={setDiscardOpen}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Discard this sale draft?</AlertDialogTitle>
            <AlertDialogDescription>
              Clear the items, customer and payment details. Nothing has been
              sold.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              disabled={checkoutPending}
              onClick={() => {
                setDiscardOpen(false)
                if (
                  salePosting.isRetained() ||
                  held.isRetained() ||
                  resumeInFlight.current
                )
                  return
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

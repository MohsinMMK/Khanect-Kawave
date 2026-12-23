import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { ArrowDown02Icon, ArrowUp02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"
import { useNavigate, useRouterState } from "@tanstack/react-router"

import { Button } from "@/components/ui/button"
import {
  CommandFooter,
  CommandGroup,
  CommandGroupLabel,
  CommandItem,
  CommandShortcut,
} from "@/components/ui/command"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import { catalogIdentity } from "@/features/devices/device-identity"
import { newInvoiceLink } from "@/features/invoices/invoice-links"
import type { MoneyActionId } from "@/features/money/money-model"
import { useNewSale } from "@/features/sell/use-new-sale"
import {
  fetchDevices,
  fetchDocumentPage,
  fetchParties,
  fetchProducts,
  fetchSalesWorkPage,
  fetchVariants,
} from "@/lib/api"
import { useT } from "@/lib/i18n/i18n"
import { useCurrentPinTarget, useNavMemory } from "@/components/nav-memory"
import { useNavPinActions } from "@/components/nav-pin-actions"
import { keys } from "@/lib/query-keys"
import type {
  DeviceView,
  DocumentSummary,
  RetailCapabilities,
  Role,
  SalesWorkSummary,
} from "@/lib/types"
import { requestGettingStarted } from "@/components/getting-started-bus"
import { requestOnboarding } from "@/components/onboarding/onboarding-bus"
import { PaletteDialog } from "./palette-dialog"
import { blockRetainedPosting } from "./retained-posting-guard"
import {
  inEditableField,
  subscribePaletteOpen,
  takeHeldShortcutKeys,
} from "./palette-bus"
import {
  GO_TARGETS,
  canGoTo,
  settingDefs,
  shortcutDefs,
  type SettingDef,
  type ShortcutDef,
} from "./shortcut-defs"
import {
  RESULTS_PER_GROUP,
  filterParties,
  filterProducts,
  filterVariants,
  isFullIdentifier,
  isImeiIdentifier,
} from "./palette-search"
import {
  beginKeySequence,
  consumeKeySequence,
  isKeySequencePending,
  endKeySequence,
} from "./sequence-guard"

const SEARCH_DEBOUNCE_MS = 250
const PHONE_QUERY = "(max-width: 767px), (pointer: coarse)"
function subscribePhone(onChange: () => void): () => void {
  const query = window.matchMedia(PHONE_QUERY)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}
function phoneSnapshot(): boolean {
  return window.innerWidth < 768 || window.matchMedia(PHONE_QUERY).matches
}
const desktopSnapshot = () => false

const OPEN_OVERLAY =
  '[role="dialog"][data-open], [role="alertdialog"][data-open]'

/** The parts of a key press the `g` + letter and `/` shortcuts read. */
type ShortcutKeyPress = Pick<
  KeyboardEvent,
  "code" | "key" | "shiftKey" | "target" | "preventDefault"
>

function overlayOpen(): boolean {
  return Boolean(document.querySelector(OPEN_OVERLAY))
}

function isDocumentEditorPath(pathname: string): boolean {
  return (
    pathname === "/invoices/new" ||
    pathname.startsWith("/invoices/drafts/") ||
    pathname.startsWith("/quotes/")
  )
}

function codeToLetter(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase()
  return null
}

function useDebouncedValue(value: string, delayMs: number): string {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs)
    return () => window.clearTimeout(timer)
  }, [value, delayMs])
  return debounced
}

type RemoteGroup<T> = {
  status: "idle" | "pending" | "ready" | "error"
  rows: T[]
  /** The debounced query (and retry generation) these rows answer. */
  search: string
  run: number
}

type RemoteResults = {
  invoices: RemoteGroup<DocumentSummary>
  quotes: RemoteGroup<SalesWorkSummary>
  devices: RemoteGroup<DeviceView>
}

const IDLE_REMOTE: RemoteResults = {
  invoices: { status: "idle", rows: [], search: "", run: 0 },
  quotes: { status: "idle", rows: [], search: "", run: 0 },
  devices: { status: "idle", rows: [], search: "", run: 0 },
}

function Hint({ children }: { children: string }) {
  return (
    <span dir="ltr">
      <Kbd>{children}</Kbd>
    </span>
  )
}

export function CommandPalette({
  role,
  features,
  granted,
  managed,
}: {
  role: Role
  features: RetailCapabilities
  /** Session capabilities such as `member_manage`. Owners do not need this list. */
  granted?: readonly string[]
  /** Signed in with an email account, so Contact support and Your data apply. */
  managed?: boolean
}) {
  const phone = useSyncExternalStore(
    subscribePhone,
    phoneSnapshot,
    desktopSnapshot
  )
  const navigate = useNavigate()
  const t = useT()
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const { openSale } = useNewSale()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [searchNonce, setSearchNonce] = useState(0)
  const [remote, setRemote] = useState<RemoteResults>(IDLE_REMOTE)
  const lastFocused = useRef<HTMLElement | null>(null)
  const openRef = useRef(open)
  useEffect(() => {
    openRef.current = open
  }, [open])
  /** Action queued while the palette dismisses; runs after React commits. */
  const pendingRun = useRef<(() => void) | null>(null)

  const openPalette = useCallback((returnFocus?: HTMLElement | null) => {
    // Already open: its search and where focus returns stay as they are.
    if (openRef.current) return
    if (
      typeof document !== "undefined" &&
      document.activeElement instanceof HTMLElement
    ) {
      lastFocused.current = returnFocus ?? document.activeElement
    }
    endKeySequence()
    setRemote(IDLE_REMOTE)
    setOpen(true)
  }, [])

  const handleOpenChange = useCallback((next: boolean) => {
    setOpen(next)
    if (next) {
      setRemote(IDLE_REMOTE)
      return
    }
    setQuery("")
    endKeySequence()
    lastFocused.current?.focus?.()
  }, [])

  const closeThenRun = useCallback((run: () => void) => {
    if (blockRetainedPosting()) return
    pendingRun.current = run
    setOpen(false)
    setQuery("")
  }, [])

  // A queued action runs only after dismissal commits, with focus handed
  // back through the original trigger first — so New sale captures the
  // trigger (not the palette) as its return focus.
  useEffect(() => {
    if (open) return
    const run = pendingRun.current
    if (!run) return
    pendingRun.current = null
    lastFocused.current?.focus?.()
    if (!blockRetainedPosting()) run()
  }, [open])

  // A retired session/business generation unmounts the palette through its
  // epoch key; never leave a consumed sequence or a queued action behind.
  useEffect(
    () => () => {
      pendingRun.current = null
      endKeySequence()
    },
    []
  )

  useEffect(() => subscribePaletteOpen(openPalette), [openPalette])

  // ⌘K / Ctrl+K wins in the capture phase and calls preventDefault, so the
  // document editors' own item-search binding (which respects
  // defaultPrevented) never also fires.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.code !== "KeyK") return
      if (!(event.metaKey || event.ctrlKey)) return
      if (event.altKey || event.shiftKey) return
      event.preventDefault()
      openPalette()
    }
    window.addEventListener("keydown", onKeyDown, true)
    return () => window.removeEventListener("keydown", onKeyDown, true)
  }, [openPalette])

  // `g` + letter navigation and `/` page search. A destination letter
  // navigates only while a `g` sequence is pending; bare letters do nothing.
  // All three stay out of editable fields, IME composition (including the
  // keyCode 229 fallback), repeats and open dialogs. `/` additionally yields
  // to the document editors: theirs runs first and sets defaultPrevented,
  // and editor paths are skipped outright.
  useEffect(() => {
    function handleShortcutKey(event: ShortcutKeyPress) {
      if (event.code === "KeyG" && !event.shiftKey) {
        if (open || overlayOpen()) return
        if (inEditableField(event.target)) return
        beginKeySequence()
        return
      }
      const letter = codeToLetter(event.code)
      if (letter && !event.shiftKey) {
        // Read the pending state before clearing it: only a `g` sequence
        // earns navigation. The consumed marker survives this dispatch (it
        // clears in a microtask) so `g d` never toggles the theme, whatever
        // order listeners run in.
        if (!consumeKeySequence()) return
        if (open || overlayOpen()) return
        if (inEditableField(event.target)) return
        // The press belongs to the sequence: a page's own letter shortcuts
        // (the calendar's D, M and C) must not run as well.
        event.preventDefault()
        if (letter === "d") return
        const target = GO_TARGETS.find((entry) => entry.letter === letter)
        if (!target || !canGoTo(target.to, role)) return
        if (blockRetainedPosting()) return
        void navigate({ to: target.to })
        return
      }
      if (event.key === "/" && !event.shiftKey) {
        endKeySequence()
        if (open || overlayOpen()) return
        if (inEditableField(event.target)) return
        if (isDocumentEditorPath(pathname)) return
        // The page header's search comes first: its open field, or the
        // icon that declares the same shortcut and opens it with focus.
        // Any other page search is the fallback. A page whose main field is
        // a message box (Agents) declares it on its textbox, which is an
        // editable element rather than a field.
        const shortcutTarget = document.querySelector(
          'main input[aria-keyshortcuts="/"]:not([disabled]), main textarea[aria-keyshortcuts="/"]:not([disabled]), main button[aria-keyshortcuts="/"]:not([disabled]), main [role="textbox"][aria-keyshortcuts="/"]'
        )
        if (shortcutTarget instanceof HTMLButtonElement) {
          event.preventDefault()
          shortcutTarget.click()
          return
        }
        const input =
          shortcutTarget ??
          document.querySelector(
            'main [data-slot="input-group"] input:not([disabled])'
          )
        if (input instanceof HTMLElement) {
          event.preventDefault()
          input.focus()
        }
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.repeat
      )
        return
      if (event.metaKey || event.ctrlKey || event.altKey) {
        endKeySequence()
        return
      }
      handleShortcutKey(event)
    }
    // Presses the mount held while this code loaded replay once, in order,
    // unless the user has since moved into a field or a dialog: a late
    // replay must never pull focus away mid-typing.
    const heldPresses = takeHeldShortcutKeys()
    if (inEditableField(document.activeElement) || overlayOpen()) {
      if (heldPresses.length > 0) endKeySequence()
    } else {
      for (const press of heldPresses) {
        handleShortcutKey({ ...press, preventDefault: () => undefined })
      }
    }
    // The key after `g` is read before the page sees it; everything else
    // waits its turn, so a page's own shortcut still wins.
    function onPendingKeyDown(event: KeyboardEvent) {
      if (isKeySequencePending() && codeToLetter(event.code)) onKeyDown(event)
    }
    window.addEventListener("keydown", onPendingKeyDown, true)
    window.addEventListener("keydown", onKeyDown)
    return () => {
      window.removeEventListener("keydown", onPendingKeyDown, true)
      window.removeEventListener("keydown", onKeyDown)
    }
  }, [navigate, open, pathname, role])

  const shortcuts = useMemo(
    () => shortcutDefs(role, features, granted),
    [role, features, granted]
  )
  const settings = useMemo(
    () => settingDefs(role, features, granted, managed),
    [role, features, granted, managed]
  )

  const trimmedQuery = query.trim()
  const debouncedQuery = useDebouncedValue(trimmedQuery, SEARCH_DEBOUNCE_MS)

  // Existing full-list queries, filtered client-side. They only load while
  // the palette is open.
  const partiesQuery = useQuery({
    queryKey: keys.parties,
    queryFn: fetchParties,
    enabled: open,
    staleTime: 30_000,
  })
  const productsQuery = useQuery({
    queryKey: keys.products,
    queryFn: fetchProducts,
    enabled: open,
    staleTime: 30_000,
  })
  const variantsQuery = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
    enabled: open,
    staleTime: 30_000,
  })

  // Server search with debounce. Each group settles independently: one
  // failed or slow lookup never suppresses the others. An AbortController
  // cancels obsolete requests when the query changes or the palette closes.
  // Freshness is derived during render by comparing each group's answered
  // query, never by a synchronous setState.
  const devicesAllowed = features.device_identity
  useEffect(() => {
    const search = debouncedQuery.trim()
    if (!open || !search) {
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    const run = searchNonce
    function settle<T>(
      group: "invoices" | "quotes" | "devices",
      rows: T[]
    ): void {
      setRemote((previous) => ({
        ...previous,
        [group]: { status: "ready", rows, search, run },
      }))
    }
    function fail(group: "invoices" | "quotes" | "devices"): void {
      if (signal.aborted) return
      setRemote((previous) => ({
        ...previous,
        [group]: { status: "error", rows: [], search, run },
      }))
    }
    void fetchDocumentPage(
      { scope: "sale", search, limit: RESULTS_PER_GROUP },
      signal
    ).then(
      (page) => settle("invoices", page.rows.slice(0, RESULTS_PER_GROUP)),
      () => fail("invoices")
    )
    void fetchSalesWorkPage({ search, limit: RESULTS_PER_GROUP }, signal).then(
      (page) => settle("quotes", page.items.slice(0, RESULTS_PER_GROUP)),
      () => fail("quotes")
    )
    if (devicesAllowed && isFullIdentifier(search)) {
      const lookup = isImeiIdentifier(search)
        ? fetchDevices({ imei: search }, signal)
        : fetchDevices({ serial: search }, signal)
      void lookup.then(
        (devices) => settle("devices", devices.slice(0, RESULTS_PER_GROUP)),
        () => fail("devices")
      )
    } else {
      settle("devices", [])
    }
    return () => {
      controller.abort()
    }
  }, [debouncedQuery, open, searchNonce, devicesAllowed])

  const matchingShortcuts = useMemo(() => {
    const needle = trimmedQuery.toLowerCase()
    if (!needle) return shortcuts
    return shortcuts.filter((item) => item.label.toLowerCase().includes(needle))
  }, [shortcuts, trimmedQuery])
  // Pin or unpin what is on screen: the open record, else the page.
  const pinTarget = useCurrentPinTarget()
  const { isPinned } = useNavMemory()
  const pins = useNavPinActions()
  const pinTargetPinned = pinTarget ? isPinned(pinTarget.href) : false
  const pinItemLabel = pinTarget
    ? pinTarget.kind === "page"
      ? t(pinTargetPinned ? "shell.unpinThisPage" : "shell.pinThisPage")
      : t(pinTargetPinned ? "shell.unpin" : "shell.pin", {
          label: pinTarget.label,
        })
    : null
  const pinItemMatches =
    pinItemLabel !== null &&
    (!trimmedQuery ||
      pinItemLabel.toLowerCase().includes(trimmedQuery.toLowerCase()))
  const matchingSettings = useMemo(() => {
    const needle = trimmedQuery.toLowerCase()
    if (!needle) return settings
    return settings.filter((item) => item.label.toLowerCase().includes(needle))
  }, [settings, trimmedQuery])

  const matchingParties = useMemo(
    () => filterParties(partiesQuery.data ?? [], trimmedQuery),
    [partiesQuery.data, trimmedQuery]
  )
  const matchingProducts = useMemo(
    () => filterProducts(productsQuery.data ?? [], trimmedQuery),
    [productsQuery.data, trimmedQuery]
  )
  const matchingVariants = useMemo(
    () => filterVariants(variantsQuery.data ?? [], trimmedQuery),
    [variantsQuery.data, trimmedQuery]
  )
  // A device result reads as the device (its item), its numbers after.
  function deviceResultLabel(device: DeviceView): string {
    const numbers = device.identifiers.map((entry) => entry.value).join(" · ")
    const identity = catalogIdentity(device)
    const name = identity.context ? identity.name : ""
    return [name, numbers].filter(Boolean).join(" · ") || device.id
  }

  // Products and variants share one capped group instead of ten rows.
  const combinedProducts = useMemo(() => {
    const products = matchingProducts.slice(0, RESULTS_PER_GROUP)
    const variants = matchingVariants.slice(
      0,
      RESULTS_PER_GROUP - products.length
    )
    return [...products, ...variants]
  }, [matchingProducts, matchingVariants])

  const searching = trimmedQuery.length > 0
  // A group only speaks for the current query (and retry generation);
  // anything else renders as pending so stale rows never flash.
  function currentGroup<T>(group: RemoteGroup<T>): RemoteGroup<T> | null {
    if (
      !searching ||
      group.search !== trimmedQuery ||
      group.run !== searchNonce
    ) {
      return null
    }
    return group
  }
  const invoiceView = currentGroup(remote.invoices)
  const quoteView = currentGroup(remote.quotes)
  const deviceView = currentGroup(remote.devices)
  const remoteFailed =
    invoiceView?.status === "error" ||
    quoteView?.status === "error" ||
    deviceView?.status === "error"
  const showDevices =
    searching && devicesAllowed && isFullIdentifier(trimmedQuery)
  const nothingFound =
    invoiceView?.status === "ready" &&
    quoteView?.status === "ready" &&
    (!showDevices || deviceView?.status === "ready") &&
    !partiesQuery.isPending &&
    !productsQuery.isPending &&
    !variantsQuery.isPending &&
    matchingShortcuts.length === 0 &&
    matchingSettings.length === 0 &&
    invoiceView.rows.length === 0 &&
    quoteView.rows.length === 0 &&
    matchingParties.length === 0 &&
    combinedProducts.length === 0 &&
    (!showDevices || (deviceView?.rows.length ?? 0) === 0)

  function retrySearch(): void {
    void partiesQuery.refetch()
    void productsQuery.refetch()
    void variantsQuery.refetch()
    setSearchNonce((nonce) => nonce + 1)
  }

  function runShortcut(item: ShortcutDef): void {
    switch (item.kind) {
      case "sale":
        closeThenRun(() => openSale())
        break
      case "invoice":
        closeThenRun(() => void navigate(newInvoiceLink()))
        break
      case "quote":
        closeThenRun(() => void navigate({ to: "/quotes/new", search: {} }))
        break
      case "receive-stock":
        closeThenRun(
          () => void navigate({ to: "/purchases", search: { create: true } })
        )
        break
      case "purchase-order":
        closeThenRun(
          () =>
            void navigate({ to: "/purchase-orders", search: { create: true } })
        )
        break
      case "trade-in":
        closeThenRun(
          () => void navigate({ to: "/trade-ins", search: { create: true } })
        )
        break
      case "catalog-create":
        closeThenRun(
          () => void navigate({ to: "/catalog", search: { create: true } })
        )
        break
      case "stocktake":
        closeThenRun(
          () => void navigate({ to: "/stocktakes", search: { create: true } })
        )
        break
      case "adjustment":
        closeThenRun(
          () => void navigate({ to: "/adjustments", search: { create: true } })
        )
        break
      case "transfers":
        closeThenRun(() => void navigate({ to: "/transfers" }))
        break
      case "money":
        closeThenRun(
          () =>
            void navigate({
              to: "/money",
              search: {
                task: item.moneyTask as MoneyActionId,
                party: undefined,
              },
            })
        )
        break
      case "period":
        closeThenRun(
          () =>
            void navigate({ to: "/accounting", search: { task: "new-period" } })
        )
        break
      case "calendar":
        closeThenRun(() => void navigate({ to: "/calendar" }))
        break
      case "guide":
        closeThenRun(() => requestGettingStarted())
        break
      case "tour":
        closeThenRun(() => requestOnboarding("tour"))
        break
    }
  }

  function runSetting(item: SettingDef): void {
    closeThenRun(() => {
      void navigate({
        to: "/settings/$section",
        params: { section: item.section },
      })
    })
  }

  // Plain text, not a disabled item: the list highlights its first item, so an
  // item here would keep Enter from opening the first real result.
  function statusRow(key: string, text: string) {
    return (
      <div
        key={key}
        data-slot="command-status"
        className="flex min-h-8 items-center px-2 py-1 text-sm text-muted-foreground sm:min-h-7"
      >
        {text}
      </div>
    )
  }

  return (
    <PaletteDialog
      open={open}
      onOpenChange={handleOpenChange}
      title="Search & actions"
      note="Start a task or find an invoice, quote, customer, product or device."
      placeholder={
        phone ? "Search…" : "Search actions, invoices, quotes, customers…"
      }
      query={query}
      onQueryChange={setQuery}
      finalFocus={lastFocused}
      footer={
        !phone ? (
          <CommandFooter>
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-2">
                <KbdGroup dir="ltr">
                  <Kbd>
                    <HugeiconsIcon icon={ArrowUp02Icon} strokeWidth={2} />
                  </Kbd>
                  <Kbd>
                    <HugeiconsIcon icon={ArrowDown02Icon} strokeWidth={2} />
                  </Kbd>
                </KbdGroup>
                <span>to move</span>
              </div>
              <div className="flex items-center gap-2">
                <Hint>↵</Hint>
                <span>to open</span>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Hint>esc</Hint>
              <span>to close</span>
            </div>
          </CommandFooter>
        ) : null
      }
    >
      {matchingShortcuts.length > 0 ? (
        <CommandGroup>
          <CommandGroupLabel>{t("palette.shortcuts")}</CommandGroupLabel>
          {matchingShortcuts.map((item) => (
            <CommandItem
              key={item.id}
              value={item.id}
              onClick={() => runShortcut(item)}
            >
              {item.label}
              {item.hint && !phone ? (
                <CommandShortcut dir="ltr">{item.hint}</CommandShortcut>
              ) : null}
            </CommandItem>
          ))}
        </CommandGroup>
      ) : null}
      {pinItemMatches && pinTarget ? (
        <CommandGroup>
          <CommandGroupLabel>{t("shell.pinned")}</CommandGroupLabel>
          <CommandItem
            value="pin-current"
            onClick={() =>
              closeThenRun(() => pins.toggle(pinTarget, { announce: true }))
            }
          >
            {pinItemLabel}
          </CommandItem>
        </CommandGroup>
      ) : null}
      {matchingSettings.length > 0 ? (
        <CommandGroup>
          <CommandGroupLabel>{t("palette.settings")}</CommandGroupLabel>
          {matchingSettings.map((item) => (
            <CommandItem
              key={item.id}
              value={item.id}
              onClick={() => runSetting(item)}
            >
              {item.label}
            </CommandItem>
          ))}
        </CommandGroup>
      ) : null}
      {searching ? (
        <CommandGroup>
          <CommandGroupLabel>{t("palette.invoices")}</CommandGroupLabel>
          {!invoiceView || invoiceView.status === "pending"
            ? statusRow("invoices-loading", "Searching invoices…")
            : invoiceView.status === "error"
              ? statusRow("invoices-error", "Invoice search is unavailable.")
              : invoiceView.rows.length === 0
                ? statusRow("invoices-empty", "No matching invoices.")
                : invoiceView.rows.map((row) => (
                    <CommandItem
                      key={row.id}
                      value={`invoice-${row.id}`}
                      onClick={() =>
                        closeThenRun(
                          () =>
                            void navigate({
                              to: "/documents/$documentId",
                              params: { documentId: row.id },
                            })
                        )
                      }
                    >
                      {row.doc_number}
                      {row.party_name ? ` · ${row.party_name}` : ""}
                    </CommandItem>
                  ))}
        </CommandGroup>
      ) : null}
      {searching ? (
        <CommandGroup>
          <CommandGroupLabel>{t("palette.quotes")}</CommandGroupLabel>
          {!quoteView || quoteView.status === "pending"
            ? statusRow("quotes-loading", "Searching quotes…")
            : quoteView.status === "error"
              ? statusRow("quotes-error", "Quote search is unavailable.")
              : quoteView.rows.length === 0
                ? statusRow("quotes-empty", "No matching quotes.")
                : quoteView.rows.map((item) => (
                    <CommandItem
                      key={item.id}
                      value={`quote-${item.id}`}
                      onClick={() =>
                        closeThenRun(
                          () =>
                            void navigate({
                              to: "/quotes/$workId",
                              params: { workId: item.id },
                            })
                        )
                      }
                    >
                      {item.work_number}
                      {item.party_name ? ` · ${item.party_name}` : ""}
                    </CommandItem>
                  ))}
        </CommandGroup>
      ) : null}
      {searching ? (
        <CommandGroup>
          <CommandGroupLabel>{t("palette.parties")}</CommandGroupLabel>
          {partiesQuery.isPending
            ? statusRow("parties-loading", "Searching customers…")
            : partiesQuery.isError
              ? statusRow(
                  "parties-error",
                  "Customers are unavailable. Use Retry search below."
                )
              : matchingParties.length === 0
                ? statusRow("parties-empty", "No matching customers.")
                : matchingParties.map((party) => (
                    <CommandItem
                      key={party.id}
                      value={`party-${party.id}`}
                      onClick={() =>
                        closeThenRun(
                          () =>
                            void navigate(
                              party.is_supplier && !party.is_customer
                                ? {
                                    to: "/suppliers",
                                    search: { supplier: party.id },
                                  }
                                : {
                                    to: "/customers",
                                    search: { customer: party.id },
                                  }
                            )
                        )
                      }
                    >
                      {party.display_name}
                    </CommandItem>
                  ))}
        </CommandGroup>
      ) : null}
      {searching ? (
        <CommandGroup>
          <CommandGroupLabel>{t("palette.products")}</CommandGroupLabel>
          {productsQuery.isPending || variantsQuery.isPending
            ? statusRow("products-loading", "Searching products…")
            : productsQuery.isError || variantsQuery.isError
              ? statusRow(
                  "products-error",
                  "Products are unavailable. Use Retry search below."
                )
              : combinedProducts.length === 0
                ? statusRow("products-empty", "No matching products.")
                : combinedProducts.map((row) =>
                    "brand" in row ? (
                      <CommandItem
                        key={row.id}
                        value={`product-${row.id}`}
                        onClick={() =>
                          closeThenRun(() => void navigate({ to: "/catalog" }))
                        }
                      >
                        {row.name}
                        {row.brand ? ` · ${row.brand}` : ""}
                      </CommandItem>
                    ) : (
                      <CommandItem
                        key={row.id}
                        value={`variant-${row.id}`}
                        onClick={() =>
                          closeThenRun(() => void navigate({ to: "/catalog" }))
                        }
                      >
                        {row.name} · {row.sku}
                      </CommandItem>
                    )
                  )}
        </CommandGroup>
      ) : null}
      {showDevices ? (
        <CommandGroup>
          <CommandGroupLabel>{t("palette.devices")}</CommandGroupLabel>
          {!deviceView || deviceView.status === "pending"
            ? statusRow("devices-loading", "Searching devices…")
            : deviceView.status === "error"
              ? statusRow("devices-error", "Device search is unavailable.")
              : deviceView.rows.length === 0
                ? statusRow("devices-empty", "No matching devices.")
                : deviceView.rows.map((device) => (
                    <CommandItem
                      key={device.id}
                      value={`device-${device.id}`}
                      onClick={() =>
                        closeThenRun(
                          () =>
                            void navigate({
                              to: "/devices",
                              search: { device: device.id },
                            })
                        )
                      }
                    >
                      {deviceResultLabel(device)}
                    </CommandItem>
                  ))}
        </CommandGroup>
      ) : null}
      {searching &&
      (remoteFailed ||
        partiesQuery.isError ||
        productsQuery.isError ||
        variantsQuery.isError) ? (
        <div className="flex justify-center p-1.5">
          <Button type="button" variant="link" onClick={retrySearch}>
            Retry search
          </Button>
        </div>
      ) : null}
      {nothingFound
        ? statusRow("no-results", `No results for “${trimmedQuery}”.`)
        : null}
    </PaletteDialog>
  )
}

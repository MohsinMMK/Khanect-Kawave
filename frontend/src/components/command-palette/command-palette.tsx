import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { useQuery } from "@tanstack/react-query"
import { useBlocker, useNavigate, useRouterState } from "@tanstack/react-router"

import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Kbd } from "@/components/ui/kbd"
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
import { keys } from "@/lib/query-keys"
import type {
  DeviceView,
  DocumentSummary,
  RetailCapabilities,
  Role,
  SalesWorkSummary,
} from "@/lib/types"
import {
  blockRetainedPosting,
  hasRetainedPosting,
} from "./retained-posting-guard"
import { subscribePaletteOpen } from "./palette-bus"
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

const EDITABLE_TARGET =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"]'
const OPEN_OVERLAY =
  '[role="dialog"][data-open], [role="alertdialog"][data-open]'

function inEditableField(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement && Boolean(target.closest(EDITABLE_TARGET))
  )
}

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
  capabilities,
  granted,
}: {
  role: Role
  capabilities?: RetailCapabilities
  /** Session capabilities such as `member_manage`. Owners do not need this list. */
  granted?: readonly string[]
}) {
  const phone = useSyncExternalStore(
    subscribePhone,
    phoneSnapshot,
    desktopSnapshot
  )
  const navigate = useNavigate()
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const { openSale } = useNewSale()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [searchNonce, setSearchNonce] = useState(0)
  const [remote, setRemote] = useState<RemoteResults>(IDLE_REMOTE)
  const lastFocused = useRef<HTMLElement | null>(null)
  /** Action queued while the palette dismisses; runs after React commits. */
  const pendingRun = useRef<(() => void) | null>(null)
  // This shell-mounted blocker covers sidebar, palette, history and search-only
  // navigation; it never offers discard for a retained posting command.
  useBlocker({
    shouldBlockFn: blockRetainedPosting,
    enableBeforeUnload: hasRetainedPosting,
    withResolver: false,
  })

  const openPalette = useCallback((returnFocus?: HTMLElement | null) => {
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
        if (letter === "d") return
        const target = GO_TARGETS.find((entry) => entry.letter === letter)
        if (!target || !canGoTo(target.to, role)) return
        event.preventDefault()
        if (blockRetainedPosting()) return
        void navigate({ to: target.to })
        return
      }
      if (event.key === "/" && !event.shiftKey) {
        endKeySequence()
        if (open || overlayOpen()) return
        if (inEditableField(event.target)) return
        if (isDocumentEditorPath(pathname)) return
        const input = document.querySelector(
          'main [data-slot="input-group"] input:not([disabled])'
        )
        if (input instanceof HTMLInputElement) {
          event.preventDefault()
          input.focus()
          return
        }
        // A compact page header keeps its search behind a button that
        // declares the same shortcut; opening it focuses the field.
        const searchButton = document.querySelector(
          'main button[aria-keyshortcuts="/"]:not([disabled])'
        )
        if (searchButton instanceof HTMLButtonElement) {
          event.preventDefault()
          searchButton.click()
        }
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [navigate, open, pathname, role])

  const shortcuts = useMemo(
    () => shortcutDefs(role, capabilities, granted),
    [role, capabilities, granted]
  )
  const settings = useMemo(
    () => settingDefs(role, capabilities, granted),
    [role, capabilities, granted]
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
  const devicesAllowed = capabilities?.device_identity !== false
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
  const productsById = useMemo(
    () =>
      new Map(
        (productsQuery.data ?? []).map((product) => [product.id, product])
      ),
    [productsQuery.data]
  )
  const variantsById = useMemo(
    () =>
      new Map(
        (variantsQuery.data ?? []).map((variant) => [variant.id, variant])
      ),
    [variantsQuery.data]
  )
  function deviceResultLabel(device: DeviceView): string {
    const numbers = device.identifiers.map((entry) => entry.value).join(" · ")
    const identity = catalogIdentity(device, variantsById, productsById)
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

  function statusRow(key: string, text: string) {
    return (
      <CommandItem key={key} disabled value={key}>
        {text}
      </CommandItem>
    )
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        variant="command"
        showCloseButton={false}
        finalFocus={lastFocused}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>Search & actions</DialogTitle>
          <DialogDescription>
            Start a task or find an invoice, quote, customer, product or device.
          </DialogDescription>
        </DialogHeader>
        <Command label="Search & actions" shouldFilter={false} loop>
          <CommandInput
            // Automatic direction keeps English placeholders readable in RTL.
            dir="auto"
            value={query}
            onValueChange={setQuery}
            placeholder={
              phone ? "Search…" : "Search actions, invoices, quotes, customers…"
            }
          />
          <CommandList>
            {matchingShortcuts.length > 0 ? (
              <CommandGroup heading="Shortcuts">
                {matchingShortcuts.map((item) => (
                  <CommandItem
                    key={item.id}
                    value={item.id}
                    onSelect={() => runShortcut(item)}
                  >
                    {item.label}
                    {item.hint && !phone ? <Hint>{item.hint}</Hint> : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
            {matchingSettings.length > 0 ? (
              <CommandGroup heading="Settings">
                {matchingSettings.map((item) => (
                  <CommandItem
                    key={item.id}
                    value={item.id}
                    onSelect={() => runSetting(item)}
                  >
                    {item.label}
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
            {searching ? (
              <CommandGroup heading="Invoices">
                {!invoiceView || invoiceView.status === "pending"
                  ? statusRow("invoices-loading", "Searching invoices…")
                  : invoiceView.status === "error"
                    ? statusRow(
                        "invoices-error",
                        "Invoice search is unavailable."
                      )
                    : invoiceView.rows.length === 0
                      ? statusRow("invoices-empty", "No matching invoices.")
                      : invoiceView.rows.map((row) => (
                          <CommandItem
                            key={row.id}
                            value={`invoice-${row.id}`}
                            onSelect={() =>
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
              <CommandGroup heading="Quotes">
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
                            onSelect={() =>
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
              <CommandGroup heading="Customers & suppliers">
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
                            onSelect={() =>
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
              <CommandGroup heading="Products">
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
                              onSelect={() =>
                                closeThenRun(
                                  () => void navigate({ to: "/catalog" })
                                )
                              }
                            >
                              {row.name}
                              {row.brand ? ` · ${row.brand}` : ""}
                            </CommandItem>
                          ) : (
                            <CommandItem
                              key={row.id}
                              value={`variant-${row.id}`}
                              onSelect={() =>
                                closeThenRun(
                                  () => void navigate({ to: "/catalog" })
                                )
                              }
                            >
                              {row.name} · {row.sku}
                            </CommandItem>
                          )
                        )}
              </CommandGroup>
            ) : null}
            {showDevices ? (
              <CommandGroup heading="Devices">
                {!deviceView || deviceView.status === "pending"
                  ? statusRow("devices-loading", "Searching devices…")
                  : deviceView.status === "error"
                    ? statusRow(
                        "devices-error",
                        "Device search is unavailable."
                      )
                    : deviceView.rows.length === 0
                      ? statusRow("devices-empty", "No matching devices.")
                      : deviceView.rows.map((device) => (
                          <CommandItem
                            key={device.id}
                            value={`device-${device.id}`}
                            onSelect={() =>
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
                <button
                  type="button"
                  onClick={retrySearch}
                  className="rounded-4xl px-3 py-2 text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:underline"
                >
                  Retry search
                </button>
              </div>
            ) : null}
            {nothingFound
              ? statusRow("no-results", `No results for “${trimmedQuery}”.`)
              : null}
          </CommandList>
          {!phone ? (
            <div className="flex items-center justify-center gap-3 border-t border-border px-3 py-2 text-xs text-muted-foreground">
              <span className="flex items-center gap-1">
                <Hint>↑↓</Hint> to move
              </span>
              <span className="flex items-center gap-1">
                <Hint>↵</Hint> to open
              </span>
              <span className="flex items-center gap-1">
                <Hint>esc</Hint> to close
              </span>
            </div>
          ) : null}
        </Command>
      </DialogContent>
    </Dialog>
  )
}

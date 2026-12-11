import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { ShoppingCart01Icon } from "@hugeicons/core-free-icons"
import { useQueryClient } from "@tanstack/react-query"
import { useBlocker, useNavigate, useRouterState } from "@tanstack/react-router"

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
import { SaleLoadingBody } from "./sale-sheet-parts"
import {
  SellCatalogContext,
  SellPageEntryContext,
  SellPageSlotContext,
  type SellCatalogControl,
  type SellOrderLink,
} from "./sell-page-slot"
import { SellPageSurface } from "./sell-page-surface"
import { NewSaleContext } from "./use-new-sale"
import { useT } from "@/lib/i18n/i18n"
import { prefetchSell } from "@/lib/prefetch"
import { toast } from "@/lib/toast"

const loadWorkspace = () => import("@/features/sell/sell-workspace")
const SaleWorkspace = lazy(() =>
  loadWorkspace().then((module) => ({ default: module.SellWorkspace }))
)

const SaleWorkspaceMountContext = createContext<ReactNode>(undefined)

/**
 * Where a provider with `separateMount` keeps the sale mounted. The sale's
 * page draws through a portal, which keeps the contexts of where it is
 * mounted, so the app places this inside its frame (sidebar, record peek).
 */
export function SaleWorkspaceMount() {
  return useContext(SaleWorkspaceMountContext)
}

/**
 * One state owner for the sale: the draft survives leaving the Sell page and
 * coming back, and draws on that page only while it shows. With
 * `separateMount`, the sale stays mounted at `SaleWorkspaceMount` instead of
 * here.
 */
export function SaleWorkspaceProvider({
  children,
  separateMount = false,
  disabled = false,
  onCheckoutChange,
}: {
  children: ReactNode
  separateMount?: boolean
  /** This person cannot sell: nothing loads ahead and Alt+N does nothing. */
  disabled?: boolean
  /** Whether the checkout fills the page. */
  onCheckoutChange?: (shown: boolean) => void
}) {
  const t = useT()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  // The Sell page's body, while the page shows.
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  // The page's catalog view, while the page shows.
  const [catalog, setCatalog] = useState<SellCatalogControl | null>(null)
  const open = pathname === "/sell" && slot !== null
  const [draft, setDraft] = useState<{
    generation: number
    replacementFor?: string
    /** The saved return an exchange sale follows. */
    exchange?: string
  } | null>(null)
  const [replacementRequest, setReplacementRequest] = useState<{
    replacementFor: string
    customerId?: string
    exchange?: string
  } | null>(null)
  const draftRef = useRef(draft)
  useEffect(() => {
    draftRef.current = draft
  }, [draft])
  const saleGuard = useRef(false)
  const handleGuardChange = useCallback((guarded: boolean) => {
    saleGuard.current = guarded
  }, [])
  const cartFilled = useRef(false)
  const handleCartChange = useCallback((filled: boolean) => {
    cartFilled.current = filled
  }, [])
  const resetOnNextOpen = useRef(false)

  const warmSale = useCallback(() => {
    // Module loading is also awaited by Suspense; prefetch has endpoint fallback.
    void loadWorkspace().catch((error: unknown) => {
      console.error("Could not preload the sale workspace", error)
    })
    void prefetchSell(queryClient)
  }, [queryClient])

  useEffect(() => {
    if (disabled) return
    const timer = window.setTimeout(warmSale, 750)
    return () => window.clearTimeout(timer)
  }, [disabled, warmSale])

  const customerRequestId = useRef(0)
  const [customerRequest, setCustomerRequest] = useState<{
    id: number
    generation: number
    partyId: string
  } | null>(null)

  const orderRequestId = useRef(0)
  const [orderRequest, setOrderRequest] = useState<{
    id: number
    generation: number
    link: SellOrderLink
  } | null>(null)

  const enterSale = useCallback(
    (
      replacementFor?: string,
      customerId?: string,
      order?: SellOrderLink,
      exchange?: string
    ) => {
      if (saleGuard.current) return
      const current = draftRef.current
      if (
        replacementFor &&
        current &&
        !resetOnNextOpen.current &&
        (current.replacementFor !== replacementFor ||
          current.exchange !== exchange)
      ) {
        // An exchange's return is saved already, so an empty cart gives way.
        if (!exchange || cartFilled.current) {
          setReplacementRequest({ replacementFor, customerId, exchange })
          return
        }
        resetOnNextOpen.current = true
      }
      const freshDraft = !current || resetOnNextOpen.current
      const generation = freshDraft
        ? (current?.generation ?? -1) + 1
        : current.generation
      if (freshDraft) {
        resetOnNextOpen.current = false
        setDraft({ generation, replacementFor, exchange })
      }
      if (customerId) {
        customerRequestId.current += 1
        setCustomerRequest({
          id: customerRequestId.current,
          generation,
          partyId: customerId,
        })
      }
      if (order) {
        orderRequestId.current += 1
        setOrderRequest({
          id: orderRequestId.current,
          generation,
          link: order,
        })
      }
      warmSale()
    },
    [warmSale]
  )
  const openSale = useCallback(
    (replacementFor?: string) => {
      enterSale(replacementFor)
      void navigate({ to: "/sell" })
    },
    [enterSale, navigate]
  )
  const sellTo = useCallback(
    (customerId: string) => {
      enterSale(undefined, customerId)
      void navigate({ to: "/sell" })
    },
    [enterSale, navigate]
  )

  // Arriving on Sell re-renders this provider; a stable value keeps every
  // "New sale" button below it from re-rendering too.
  const newSale = useMemo(
    () => ({ openSale, sellTo, warmSale }),
    [openSale, sellTo, warmSale]
  )
  const sellPageEntry = useMemo(
    () => ({ setSlot, enterSale, setCatalog }),
    [enterSale]
  )

  // A sale that is saving, or a held sale that is opening, finishes on its
  // page: its answer must not land on a page nobody is looking at.
  useBlocker({
    shouldBlockFn: ({ current, next }) => {
      if (
        !saleGuard.current ||
        current.pathname !== "/sell" ||
        next.pathname === "/sell"
      )
        return false
      toast.info("Wait for the sale to finish saving")
      return true
    },
    enableBeforeUnload: () => saleGuard.current,
    withResolver: false,
  })

  // Your shops is outside the staff shell, so going there closes the sale.
  const leaving = useBlocker({
    shouldBlockFn: ({ next }) =>
      next.pathname === "/your-shops" &&
      cartFilled.current &&
      !resetOnNextOpen.current,
    enableBeforeUnload: false,
    withResolver: true,
  })

  useEffect(() => {
    if (disabled) return
    function handleShortcut(event: KeyboardEvent) {
      if (
        !event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.repeat ||
        event.isComposing ||
        (event.code !== "KeyN" && event.key.toLowerCase() !== "n")
      )
        return
      const target = event.target
      if (
        target instanceof HTMLElement &&
        target.closest(
          'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="dialog"], [role="alertdialog"]'
        )
      )
        return
      if (
        document.querySelector(
          '[role="dialog"][data-open], [role="alertdialog"][data-open]'
        )
      )
        return
      event.preventDefault()
      openSale()
    }
    window.addEventListener("keydown", handleShortcut)
    return () => window.removeEventListener("keydown", handleShortcut)
  }, [disabled, openSale])

  const workspace = draft ? (
    <Suspense
      fallback={
        // The same frame the empty sale gives way to.
        <SellPageSurface open={open} title="New sale" icon={ShoppingCart01Icon}>
          <SaleLoadingBody label="Preparing new sale" />
        </SellPageSurface>
      }
    >
      <SaleWorkspace
        key={draft.generation}
        open={open}
        initialReplacementFor={draft.replacementFor}
        exchangeReturn={draft.exchange}
        customerRequest={
          customerRequest?.generation === draft.generation
            ? customerRequest
            : undefined
        }
        orderRequest={
          orderRequest?.generation === draft.generation
            ? orderRequest
            : undefined
        }
        onStartTable={(table) => {
          if (saleGuard.current) return
          resetOnNextOpen.current = false
          const generation = draft.generation + 1
          orderRequestId.current += 1
          setOrderRequest({
            id: orderRequestId.current,
            generation,
            link: { table },
          })
          setDraft({ generation })
        }}
        onGuardChange={handleGuardChange}
        onCartChange={handleCartChange}
        onCheckoutChange={onCheckoutChange}
        onCompleted={() => {
          resetOnNextOpen.current = true
        }}
        onStartAnother={() => {
          if (saleGuard.current) return
          resetOnNextOpen.current = false
          setDraft((current) => ({
            generation: (current?.generation ?? 0) + 1,
          }))
        }}
      />
    </Suspense>
  ) : null

  return (
    <NewSaleContext.Provider value={newSale}>
      <SellPageEntryContext.Provider value={sellPageEntry}>
        <SellPageSlotContext.Provider value={slot}>
          <SellCatalogContext.Provider value={catalog}>
            <SaleWorkspaceMountContext.Provider value={workspace}>
              {children}
            </SaleWorkspaceMountContext.Provider>
            {separateMount ? null : workspace}
          </SellCatalogContext.Provider>
        </SellPageSlotContext.Provider>
      </SellPageEntryContext.Provider>
      <AlertDialog
        open={replacementRequest !== null}
        onOpenChange={(next) => {
          if (!next) setReplacementRequest(null)
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {replacementRequest?.exchange
                ? "Start the exchange sale?"
                : "Start a replacement sale?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {replacementRequest?.exchange
                ? "The return is saved. Discard the current sale draft and choose the new items."
                : "Discard the current sale draft and start a separate replacement sale. Nothing has been sold yet."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep draft</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (saleGuard.current) return
                const request = replacementRequest
                setReplacementRequest(null)
                if (!request) return
                resetOnNextOpen.current = true
                enterSale(
                  request.replacementFor,
                  request.customerId,
                  undefined,
                  request.exchange
                )
              }}
            >
              {replacementRequest?.exchange
                ? "Discard and choose items"
                : "Discard and start replacement"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={leaving.status === "blocked"}
        onOpenChange={(next) => {
          if (!next) leaving.reset?.()
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("shell.leaveSale.title")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("shell.leaveSale.help")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("shell.leaveSale.stay")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => leaving.proceed?.()}>
              {t("shell.leaveSale.leave")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </NewSaleContext.Provider>
  )
}

import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { ShoppingCart01Icon } from "@hugeicons/core-free-icons"
import { useQueryClient } from "@tanstack/react-query"
import { useNavigate, useRouterState } from "@tanstack/react-router"

import { FormSheet } from "@/components/form-sheet"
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
import {
  SaleLoadingBody,
  SaleLoadingFooter,
  SaleSheetIcon,
} from "./sale-sheet-parts"
import { NewSaleContext } from "./use-new-sale"
import { prefetchSell } from "@/lib/prefetch"

const loadWorkspace = () => import("@/features/sell/sell-workspace")
const SaleWorkspace = lazy(() =>
  loadWorkspace().then((module) => ({ default: module.SellWorkspace }))
)

/** One state owner survives closing the overlay and changing the background page. */
export function SaleWorkspaceProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<{
    generation: number
    replacementFor?: string
  } | null>(null)
  const [replacementRequest, setReplacementRequest] = useState<string | null>(
    null
  )
  const draftRef = useRef(draft)
  useEffect(() => {
    draftRef.current = draft
  }, [draft])
  const saleGuard = useRef(false)
  const handleGuardChange = useCallback((guarded: boolean) => {
    saleGuard.current = guarded
  }, [])
  const resetOnNextOpen = useRef(false)
  const returnFocusRef = useRef<HTMLElement | null>(null)

  const warmSale = useCallback(() => {
    // Module loading is also awaited by Suspense; prefetch has endpoint fallback.
    void loadWorkspace().catch((error: unknown) => {
      console.error("Could not preload the sale workspace", error)
    })
    void prefetchSell(queryClient)
  }, [queryClient])

  useEffect(() => {
    const timer = window.setTimeout(warmSale, 750)
    return () => window.clearTimeout(timer)
  }, [warmSale])

  const customerRequestId = useRef(0)
  const [customerRequest, setCustomerRequest] = useState<{
    id: number
    generation: number
    partyId: string
  } | null>(null)

  const startSale = useCallback(
    (replacementFor?: string, customerId?: string) => {
      if (saleGuard.current) return
      returnFocusRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null
      const current = draftRef.current
      if (
        replacementFor &&
        current &&
        !resetOnNextOpen.current &&
        current.replacementFor !== replacementFor
      ) {
        setReplacementRequest(replacementFor)
        return
      }
      const freshDraft = !current || resetOnNextOpen.current
      const generation = freshDraft
        ? (current?.generation ?? -1) + 1
        : current.generation
      if (freshDraft) {
        resetOnNextOpen.current = false
        setDraft({ generation, replacementFor })
      }
      if (customerId) {
        customerRequestId.current += 1
        setCustomerRequest({
          id: customerRequestId.current,
          generation,
          partyId: customerId,
        })
      }
      setOpen(true)
      warmSale()
    },
    [warmSale]
  )
  const openSale = useCallback(
    (replacementFor?: string) => startSale(replacementFor),
    [startSale]
  )
  const sellTo = useCallback(
    (customerId: string) => startSale(undefined, customerId),
    [startSale]
  )

  // Opening the sheet re-renders this provider; a stable value keeps every
  // "New sale" button below it from re-rendering too.
  const newSale = useMemo(
    () => ({ openSale, sellTo, warmSale }),
    [openSale, sellTo, warmSale]
  )

  function changeOpen(next: boolean) {
    if (!next && saleGuard.current) return
    setOpen(next)
    if (!next && pathname === "/sell") void navigate({ to: "/", replace: true })
  }

  useEffect(() => {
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
  }, [openSale])

  return (
    <NewSaleContext.Provider value={newSale}>
      {children}
      {draft ? (
        <Suspense
          fallback={
            // Matches the empty sale it gives way to (width, phone height,
            // header and footer), so the sheet keeps its size once it loads.
            <FormSheet
              open={open}
              onOpenChange={changeOpen}
              title="New sale"
              headerLayout="record"
              titleLeading={<SaleSheetIcon icon={ShoppingCart01Icon} />}
              presentation="sale"
              size="lg"
              contentSizing="content"
              desktopContentSizing="fill"
              returnFocusRef={returnFocusRef}
              footerDensity="band"
              footer={<SaleLoadingFooter onClose={() => changeOpen(false)} />}
              showMobileClose={false}
            >
              <SaleLoadingBody label="Preparing new sale" />
            </FormSheet>
          }
        >
          <SaleWorkspace
            key={draft.generation}
            open={open}
            onOpenChange={changeOpen}
            initialReplacementFor={draft.replacementFor}
            customerRequest={
              customerRequest?.generation === draft.generation
                ? customerRequest
                : undefined
            }
            returnFocusRef={returnFocusRef}
            onGuardChange={handleGuardChange}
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
      ) : null}
      <AlertDialog
        open={replacementRequest !== null}
        onOpenChange={(next) => {
          if (!next) {
            setReplacementRequest(null)
            changeOpen(false)
          }
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Start a replacement sale?</AlertDialogTitle>
            <AlertDialogDescription>
              Discard the current sale draft and start a separate replacement
              sale. Nothing has been sold yet.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep draft</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (saleGuard.current) return
                const replacementFor = replacementRequest ?? undefined
                setReplacementRequest(null)
                resetOnNextOpen.current = false
                setDraft((current) => ({
                  generation: (current?.generation ?? 0) + 1,
                  replacementFor,
                }))
                setOpen(true)
              }}
            >
              Discard and start replacement
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </NewSaleContext.Provider>
  )
}

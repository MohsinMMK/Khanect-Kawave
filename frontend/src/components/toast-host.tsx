import { useEffect, useSyncExternalStore, type ReactNode } from "react"

import { useToastClearance } from "@/components/toast-clearance"
import { ToastProvider, type ToastPosition } from "@/components/ui/toast"

// Space between a sheet header's bottom edge and the first toast.
const TOAST_GAP_PX = 8
// Auto-dismiss time when a toast gives none (ms).
const TOAST_DURATION_MS = 4000
// Toasts run across the top at this width and below.
const PHONE_QUERY = "(max-width: 600px)"

function subscribePhone(onChange: () => void): () => void {
  if (typeof window.matchMedia !== "function") return () => undefined
  const query = window.matchMedia(PHONE_QUERY)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}

function isPhone(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia(PHONE_QUERY).matches
  )
}

/**
 * Mounts coss ui's toast viewport for the whole app.
 *
 * Top right, clear of the Save and Continue buttons at a sheet's foot (owner
 * decision, 21 Oct 2026); across the top on phones. Below an open sheet's
 * header, else the viewport's own edge gap: the lowest header edge from
 * `useToastClearance` becomes `--toast-top`, which the viewport reads.
 */
export function ToastHost({
  children,
}: {
  children: ReactNode
}): React.ReactElement {
  const phone = useSyncExternalStore(subscribePhone, isPhone, () => false)
  const clearance = useToastClearance()

  useEffect(() => {
    const root = document.documentElement
    if (clearance > 0)
      root.style.setProperty("--toast-top", `${clearance + TOAST_GAP_PX}px`)
    else root.style.removeProperty("--toast-top")
    return () => {
      root.style.removeProperty("--toast-top")
    }
  }, [clearance])

  const position: ToastPosition = phone ? "top-center" : "top-right"
  return (
    <ToastProvider position={position} timeout={TOAST_DURATION_MS}>
      {children}
    </ToastProvider>
  )
}

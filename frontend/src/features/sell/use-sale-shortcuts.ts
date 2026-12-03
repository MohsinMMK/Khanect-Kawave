import { useEffect, useEffectEvent, type RefObject } from "react"

type SaleShortcutHandlers = {
  region: RefObject<HTMLElement | null>
  enabled: boolean
  onPay: () => void
  onComplete: () => void
  onCustomer: () => void
  onDiscount: () => void
  onHold?: () => void
  onHelp: () => void
}

const EDITABLE =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"]'

export function useSaleShortcuts(handlers: SaleShortcutHandlers) {
  const handleKey = useEffectEvent((event: KeyboardEvent) => {
    if (
      !handlers.enabled ||
      event.defaultPrevented ||
      event.repeat ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.ctrlKey ||
      event.metaKey
    )
      return
    if (event.target instanceof Element && event.target.closest(EDITABLE))
      return
    // Only while the sale is on screen, and no dialog is open over it.
    if (!handlers.region.current?.isConnected) return
    if (
      document.querySelector(
        '[role="dialog"][data-open], [role="alertdialog"][data-open]'
      )
    )
      return
    let action: (() => void) | undefined
    if (event.altKey && !event.shiftKey) {
      action = {
        KeyP: handlers.onPay,
        Enter: handlers.onComplete,
        KeyC: handlers.onCustomer,
        KeyD: handlers.onDiscount,
        KeyH: handlers.onHold,
      }[event.code]
    } else if (!event.altKey && event.key === "?") action = handlers.onHelp
    if (action) {
      event.preventDefault()
      action()
    }
  })
  useEffect(() => {
    window.addEventListener("keydown", handleKey)
    return () => window.removeEventListener("keydown", handleKey)
  }, [])
}

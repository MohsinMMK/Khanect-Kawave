import type { MouseEvent, ReactNode } from "react"

import { toastManager } from "@/components/ui/toast"

/**
 * The app's one way to show a toast, on coss ui's toast manager.
 *
 * It keeps the call shape the app has always used (`toast.success("Saved.")`,
 * `toast.error(message, { description })`, `toast.loading(...)` turned into a
 * result with the same `id`, `toast.dismiss(id)`), so no caller changes how it
 * reads. Every toast returns its id.
 */

type ToastKind = "success" | "error" | "warning" | "info" | "loading"

export interface ToastAction {
  label: ReactNode
  /** Runs first; the toast then closes unless the handler prevents default. */
  onClick: (event: MouseEvent<HTMLButtonElement>) => void
}

export interface ToastOptions {
  /**
   * A toast shown again with the same id replaces the earlier one in place
   * (a loading toast turning into its result, a repeated failure).
   */
  id?: string | number
  description?: ReactNode
  /** Milliseconds before the toast closes on its own. */
  duration?: number
  action?: ToastAction
}

function show(
  kind: ToastKind | undefined,
  message: ReactNode,
  options: ToastOptions = {}
): string {
  const { id: requested, action } = options
  // The action's handler closes this toast, so it needs the id the manager
  // returns; it is only read when the button is pressed, after `add` returns.
  let id = ""
  id = toastManager.add({
    ...(requested !== undefined && { id: String(requested) }),
    type: kind,
    // Errors are announced at once; everything else waits its turn.
    priority: kind === "error" ? "high" : "low",
    title: message,
    ...("description" in options && { description: options.description }),
    ...("duration" in options && { timeout: options.duration }),
    ...(action && {
      actionProps: {
        children: action.label,
        onClick: (event: MouseEvent<HTMLButtonElement>) => {
          action.onClick(event)
          if (!event.defaultPrevented) toastManager.close(id)
        },
      },
    }),
  })
  return id
}

function toastBase(message: ReactNode, options?: ToastOptions): string {
  return show(undefined, message, options)
}

export const toast = Object.assign(toastBase, {
  success: (message: ReactNode, options?: ToastOptions) =>
    show("success", message, options),
  error: (message: ReactNode, options?: ToastOptions) =>
    show("error", message, options),
  warning: (message: ReactNode, options?: ToastOptions) =>
    show("warning", message, options),
  info: (message: ReactNode, options?: ToastOptions) =>
    show("info", message, options),
  /** A toast with no icon, like `toast(...)`. */
  message: toastBase,
  /** Stays until it is replaced by the same `id` or dismissed. */
  loading: (message: ReactNode, options?: ToastOptions) =>
    show("loading", message, options),
  /** Closes one toast by id, or every toast with no id. */
  dismiss: (id?: string | number): void =>
    toastManager.close(id === undefined ? undefined : String(id)),
})

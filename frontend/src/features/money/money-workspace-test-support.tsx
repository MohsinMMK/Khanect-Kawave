import { act, render } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ComponentProps } from "react"

import { SidebarProvider } from "@/components/ui/sidebar"
import { MoneyWorkspace } from "./money-workspace"

// Shared fixtures and viewport control for the split Money workspace suites.

export function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

export const expenseAccount = {
  id: "acc-opex",
  code: "6100",
  name: "Operating expense",
  nature: "expense",
  report_group: "operating_expense",
  account_purpose: "opex",
  is_control: false,
  manual_posting_allowed: true,
  is_system: true,
  is_active: true,
}

export const utilitiesAccount = {
  id: "acc-util",
  code: "6110",
  name: "Utilities",
  nature: "expense",
  report_group: "operating_expense",
  account_purpose: "utilities",
  is_control: false,
  manual_posting_allowed: true,
  is_system: false,
  is_active: true,
}

export type MoneyWorkspaceProps = NonNullable<
  ComponentProps<typeof MoneyWorkspace>
>

export function renderMoney(
  initialTab?: MoneyWorkspaceProps["initialTab"],
  props: Omit<MoneyWorkspaceProps, "initialTab"> = {}
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const tree = (next: Omit<MoneyWorkspaceProps, "initialTab">) => (
    <QueryClientProvider client={queryClient}>
      <SidebarProvider>
        <MoneyWorkspace initialTab={initialTab} {...next} />
      </SidebarProvider>
    </QueryClientProvider>
  )
  const result = render(tree(props))
  return {
    queryClient,
    ...result,
    /** Re-renders the same mounted task with new page-controlled props. */
    rerenderMoney: (next: Omit<MoneyWorkspaceProps, "initialTab">) =>
      result.rerender(tree(next)),
  }
}

const viewportListeners = new Set<() => void>()
let viewportWidth = 1440
let viewportInstalled = false
let originalMatchMedia: typeof window.matchMedia | undefined
let originalInnerWidth: PropertyDescriptor | undefined

function setViewportWidth(width: number) {
  viewportWidth = width
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  })
}

export function installViewport(width = 1440) {
  if (!viewportInstalled) {
    originalMatchMedia = window.matchMedia
    originalInnerWidth = Object.getOwnPropertyDescriptor(window, "innerWidth")
    viewportInstalled = true
  }
  viewportListeners.clear()
  const matchMedia: typeof window.matchMedia = (
    query: string
  ): MediaQueryList => {
    type ViewportListener =
      | EventListenerOrEventListenerObject
      | ((this: MediaQueryList, event: MediaQueryListEvent) => void)
    const listeners = new Map<ViewportListener, () => void>()
    const addListener = (listener: ViewportListener | null) => {
      if (!listener || listeners.has(listener)) return
      const notify = () => {
        const event: MediaQueryListEvent = Object.assign(new Event("change"), {
          matches: mediaQueryList.matches,
          media: query,
        })
        if (typeof listener === "function") listener.call(mediaQueryList, event)
        else listener.handleEvent(event)
      }
      listeners.set(listener, notify)
      viewportListeners.add(notify)
    }
    const removeListener = (listener: ViewportListener | null) => {
      if (!listener) return
      const notify = listeners.get(listener)
      if (notify) viewportListeners.delete(notify)
      listeners.delete(listener)
    }
    const mediaQueryList: MediaQueryList = {
      get matches() {
        const maxWidth = query.match(/max-width:\s*(\d+)px/)
        return maxWidth ? viewportWidth <= Number(maxWidth[1]) : false
      },
      media: query,
      onchange: null,
      addEventListener: (_type: string, listener: ViewportListener | null) => {
        addListener(listener)
      },
      removeEventListener: (
        _type: string,
        listener: ViewportListener | null
      ) => {
        removeListener(listener)
      },
      addListener,
      removeListener,
      dispatchEvent: () => false,
    }
    return mediaQueryList
  }
  window.matchMedia = matchMedia
  setViewportWidth(width)
}

export async function resizeViewport(width: number) {
  setViewportWidth(width)
  await act(async () => {
    viewportListeners.forEach((listener) => listener())
  })
}

export function restoreViewport() {
  if (!viewportInstalled) return
  viewportInstalled = false
  viewportListeners.clear()
  if (originalMatchMedia) window.matchMedia = originalMatchMedia
  if (originalInnerWidth) {
    Object.defineProperty(window, "innerWidth", originalInnerWidth)
  } else {
    Reflect.deleteProperty(window, "innerWidth")
  }
}

export function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import type { AuthUser } from "@/lib/types"
import {
  NAV_MEMORY_PINNED_MAX,
  useNavMemory,
  type NavMemoryEntry,
} from "./nav-memory"
import { NAV_MEMORY_TOAST, useNavPinActions } from "./nav-pin-actions"

const toastMock = vi.hoisted(() => {
  const toast = vi.fn() as ReturnType<typeof vi.fn> & {
    warning: ReturnType<typeof vi.fn>
    success: ReturnType<typeof vi.fn>
  }
  toast.warning = vi.fn()
  toast.success = vi.fn()
  return toast
})

vi.mock("@/lib/toast", () => ({ toast: toastMock }))

const user: AuthUser = {
  id: "pin-actions",
  username: "staff",
  role: "cashier",
  current_business: { business_id: "shop-1", display_name: "Shop" },
}

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => user,
  useAuth: () => ({ user, isLoading: false, isError: false }),
}))

const entry = (id: number): NavMemoryEntry => ({
  href: `/customers?customer=c${id}`,
  label: `Customer ${id}`,
  kind: "customer",
})

function renderActions() {
  return renderHook(() => ({
    actions: useNavPinActions(),
    memory: useNavMemory(),
  }))
}

/** Runs the Undo of the latest undo toast. */
function undoLast() {
  const options = toastMock.mock.calls.at(-1)?.[1] as {
    id: string
    action: { onClick: () => void }
  }
  expect(options.id).toBe(NAV_MEMORY_TOAST)
  act(() => options.action.onClick())
}

beforeEach(() => {
  window.localStorage.clear()
  toastMock.mockClear()
  toastMock.warning.mockClear()
  toastMock.success.mockClear()
})

afterEach(() => window.localStorage.clear())

describe("useNavPinActions", () => {
  it("says so when Pinned is full instead of doing nothing", () => {
    const { result } = renderActions()
    for (let id = 0; id < NAV_MEMORY_PINNED_MAX; id += 1) {
      act(() => void result.current.actions.pin(entry(id)))
    }
    expect(toastMock.warning).not.toHaveBeenCalled()
    let outcome: string | undefined
    act(() => {
      outcome = result.current.actions.pin(entry(99))
    })
    expect(outcome).toBe("full")
    expect(toastMock.warning).toHaveBeenCalledWith(
      `Pinned holds ${NAV_MEMORY_PINNED_MAX}. Unpin one to add another.`,
      { id: NAV_MEMORY_TOAST }
    )
    expect(result.current.memory.isPinned(entry(99).href)).toBe(false)
  })

  it("confirms a new pin only when asked to announce it", () => {
    const { result } = renderActions()
    act(() => void result.current.actions.pin(entry(1)))
    expect(toastMock.success).not.toHaveBeenCalled()
    act(() => result.current.actions.toggle(entry(2), { announce: true }))
    expect(toastMock.success).toHaveBeenCalledTimes(1)
  })

  it("puts an unpinned record back in its place on Undo", () => {
    const { result } = renderActions()
    for (const id of [1, 2, 3]) {
      act(() => void result.current.actions.pin(entry(id)))
    }
    const before = result.current.memory.pinned.map((item) => item.href)
    act(() => result.current.actions.unpin(entry(2).href))
    expect(result.current.memory.isPinned(entry(2).href)).toBe(false)
    undoLast()
    expect(result.current.memory.pinned.map((item) => item.href)).toEqual(
      before
    )
  })

  it("says Pinned is full when Undo has no room left for the pin", () => {
    const { result } = renderActions()
    for (let id = 1; id <= NAV_MEMORY_PINNED_MAX; id += 1) {
      act(() => void result.current.actions.pin(entry(id)))
    }
    act(() => result.current.actions.unpin(entry(2).href))
    act(() => void result.current.actions.pin(entry(99)))
    toastMock.warning.mockClear()
    undoLast()
    expect(result.current.memory.isPinned(entry(2).href)).toBe(false)
    expect(toastMock.warning).toHaveBeenCalledTimes(1)
  })

  it("restores the previous order on Undo after a move", () => {
    const { result } = renderActions()
    for (const id of [1, 2, 3]) {
      act(() => void result.current.actions.pin(entry(id)))
    }
    const before = result.current.memory.pinned.map((item) => item.href)
    act(() => result.current.actions.order([...before].reverse()))
    expect(result.current.memory.pinned.map((item) => item.href)).toEqual(
      [...before].reverse()
    )
    undoLast()
    expect(result.current.memory.pinned.map((item) => item.href)).toEqual(
      before
    )
  })
})

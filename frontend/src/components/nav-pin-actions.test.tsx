import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import type { AuthUser } from "@/lib/types"
import {
  NAV_MEMORY_HIDDEN_MAX,
  NAV_MEMORY_HIDDEN_ROWS_MAX,
  NAV_MEMORY_PINNED_MAX,
  useNavMemory,
  type NavMemoryEntry,
} from "./nav-memory"
import {
  NAV_MEMORY_TOAST,
  useNavPinActions,
  useNavSidebarActions,
} from "./nav-pin-actions"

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

describe("useNavSidebarActions", () => {
  function renderSidebarActions() {
    return renderHook(() => ({
      actions: useNavSidebarActions(),
      memory: useNavMemory(),
    }))
  }

  it("hides a row with Undo that shows it again", () => {
    const { result } = renderSidebarActions()
    let hid: boolean | undefined
    act(() => {
      hid = result.current.actions.hide("page:/quotes", "Quotes")
    })
    expect(hid).toBe(true)
    expect(result.current.memory.isRowHidden("page:/quotes")).toBe(true)
    expect(toastMock.mock.calls.at(-1)?.[0]).toBe("Quotes hidden.")
    undoLast()
    expect(result.current.memory.isRowHidden("page:/quotes")).toBe(false)
  })

  it("says so, with no Undo, when the hidden list is full", () => {
    const { result } = renderSidebarActions()
    act(() => {
      for (let id = 0; id < NAV_MEMORY_HIDDEN_ROWS_MAX; id += 1) {
        result.current.memory.setRowHidden(`page:/full-${id}`, true)
      }
    })
    expect(result.current.memory.hiddenRows).toHaveLength(
      NAV_MEMORY_HIDDEN_ROWS_MAX
    )
    toastMock.mockClear()
    let hid: boolean | undefined
    act(() => {
      hid = result.current.actions.hide("page:/quotes", "Quotes")
    })
    expect(hid).toBe(false)
    expect(result.current.memory.isRowHidden("page:/quotes")).toBe(false)
    expect(toastMock).not.toHaveBeenCalled()
    expect(toastMock.warning).toHaveBeenCalledWith(
      `Hidden holds ${NAV_MEMORY_HIDDEN_ROWS_MAX}. Show one to hide another.`,
      { id: NAV_MEMORY_TOAST }
    )
  })

  it("says so, with no Undo, when a Sell section cannot be hidden", () => {
    const { result } = renderSidebarActions()
    act(() => {
      for (let id = 0; id < NAV_MEMORY_HIDDEN_MAX; id += 1) {
        result.current.memory.setSellHidden(`cat-${id}`, true)
      }
    })
    toastMock.mockClear()
    let hid: boolean | undefined
    act(() => {
      hid = result.current.actions.hideSection("cat-new", "Phones")
    })
    expect(hid).toBe(false)
    expect(result.current.memory.hiddenSell).not.toContain("cat-new")
    expect(toastMock).not.toHaveBeenCalled()
    expect(toastMock.warning).toHaveBeenCalledWith(
      `Hidden holds ${NAV_MEMORY_HIDDEN_MAX}. Show one to hide another.`,
      { id: NAV_MEMORY_TOAST }
    )
  })

  it("hides a Sell section with Undo that shows it again", () => {
    const { result } = renderSidebarActions()
    let hid: boolean | undefined
    act(() => {
      hid = result.current.actions.hideSection("cat-phones", "Phones")
    })
    expect(hid).toBe(true)
    expect(toastMock.mock.calls.at(-1)?.[0]).toBe("Phones hidden.")
    undoLast()
    expect(result.current.memory.hiddenSell).toEqual([])
  })

  it("resets the sidebar with Undo, leaving pins alone", () => {
    const { result } = renderSidebarActions()
    act(() => void result.current.memory.pin(entry(1)))
    act(() => {
      result.current.memory.setRowHidden("group:recent", true)
      result.current.memory.setSellHidden("hot", true)
      result.current.memory.setGroupOpen("recent", false)
    })
    act(() => result.current.actions.reset())
    expect(toastMock.mock.calls.at(-1)?.[0]).toBe("Sidebar reset.")
    expect(result.current.memory.hiddenRows).toEqual([])
    expect(result.current.memory.hiddenSell).toEqual([])
    expect(result.current.memory.isGroupOpen("recent")).toBe(true)
    expect(result.current.memory.isPinned(entry(1).href)).toBe(true)
    undoLast()
    expect(result.current.memory.hiddenRows).toEqual(["group:recent"])
    expect(result.current.memory.hiddenSell).toEqual(["hot"])
    expect(result.current.memory.isGroupOpen("recent")).toBe(false)
  })

  it("says so without Undo when there was nothing to reset", () => {
    const { result } = renderSidebarActions()
    act(() => result.current.actions.reset())
    expect(toastMock).toHaveBeenLastCalledWith("Sidebar reset.", {
      id: NAV_MEMORY_TOAST,
    })
  })
})

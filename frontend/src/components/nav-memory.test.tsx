import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import type { AuthUser } from "@/lib/types"
import {
  NAV_MEMORY_HIDDEN_ROWS_MAX,
  NAV_MEMORY_PINNED_MAX,
  NAV_MEMORY_LABEL_MAX,
  NAV_MEMORY_RECENT_MAX,
  PIN_TARGET_PAGE,
  useCurrentPinTarget,
  useNavMemory,
  usePinTarget,
  useRecordRecent,
  type NavMemoryEntry,
  type SidebarSnapshot,
} from "./nav-memory"

const authState: { user: AuthUser | null } = { user: null }

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => authState.user,
  useAuth: () => ({
    user: authState.user,
    isLoading: false,
    isError: false,
  }),
}))

let userCounter = 0
function signIn(businessId = "shop-1"): AuthUser {
  userCounter += 1
  const user: AuthUser = {
    id: `user-${userCounter}`,
    username: `staff${userCounter}`,
    role: "cashier",
    current_business: { business_id: businessId, display_name: "Shop" },
  }
  authState.user = user
  return user
}

function storageKeyFor(user: AuthUser): string {
  return `kawave.nav-memory:${user.id}:${user.current_business?.business_id ?? "default"}`
}

const customer: NavMemoryEntry = {
  href: "/customers?customer=c1",
  label: "Maya Stores",
  kind: "customer",
}
const invoice: NavMemoryEntry = {
  href: "/documents/inv1",
  label: "INV-00000042 · Maya",
  kind: "invoice",
}
const page: NavMemoryEntry = {
  href: "/invoices",
  label: "Invoices",
  kind: "page",
}

beforeEach(() => {
  localStorage.clear()
  authState.user = null
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("useNavMemory", () => {
  it("keeps Recent newest first, unique by href, capped and stable between renders", () => {
    signIn()
    const hook = renderHook(() => useNavMemory())
    act(() => {
      hook.result.current.recordVisit(customer)
      hook.result.current.recordVisit(invoice)
      hook.result.current.recordVisit(customer)
    })
    expect(hook.result.current.recent.map((entry) => entry.href)).toEqual([
      customer.href,
      invoice.href,
    ])
    act(() => {
      for (let index = 0; index < NAV_MEMORY_RECENT_MAX + 3; index += 1)
        hook.result.current.recordVisit({
          href: `/devices?device=d${index}`,
          label: `Device ${index}`,
          kind: "device",
        })
    })
    expect(hook.result.current.recent).toHaveLength(NAV_MEMORY_RECENT_MAX)
    expect(hook.result.current.recent[0]?.href).toBe(
      `/devices?device=d${NAV_MEMORY_RECENT_MAX + 2}`
    )
    expect(
      hook.result.current.recent.some((entry) => entry.href === customer.href)
    ).toBe(false)

    act(() => {
      hook.result.current.pin(page)
      hook.result.current.recordVisit(customer)
    })
    const { pinned, recent } = hook.result.current
    hook.rerender()
    expect(hook.result.current.pinned).toBe(pinned)
    expect(hook.result.current.recent).toBe(recent)
  })

  it("pins in order, reports pins, unpins, ignores pins past the cap and refreshes a pinned label on a new visit", () => {
    signIn()
    const hook = renderHook(() => useNavMemory())
    act(() => {
      hook.result.current.pin(page)
      hook.result.current.pin(customer)
    })
    expect(hook.result.current.pinned).toEqual([page, customer])
    expect(hook.result.current.isPinned(page.href)).toBe(true)
    expect(hook.result.current.isPinned(invoice.href)).toBe(false)
    // Pinning again keeps the position and takes the newer label.
    act(() => {
      hook.result.current.pin({ ...page, label: "All invoices" })
    })
    expect(hook.result.current.pinned.map((entry) => entry.label)).toEqual([
      "All invoices",
      customer.label,
    ])
    act(() => {
      hook.result.current.unpin(page.href)
    })
    expect(hook.result.current.pinned).toEqual([customer])
    expect(hook.result.current.isPinned(page.href)).toBe(false)
    act(() => {
      for (let index = 0; index < NAV_MEMORY_PINNED_MAX + 2; index += 1)
        hook.result.current.pin({
          href: `/quotes/q${index}`,
          label: `Quote ${index}`,
          kind: "quote",
        })
    })
    expect(hook.result.current.pinned).toHaveLength(NAV_MEMORY_PINNED_MAX)
    expect(hook.result.current.pinned[0]).toEqual(customer)
    hook.unmount()

    localStorage.clear()
    const fresh = renderHook(() => useNavMemory())
    act(() => {
      fresh.result.current.pin(customer)
      fresh.result.current.pin(page)
      fresh.result.current.recordVisit({ ...customer, label: "Maya Trading" })
    })
    expect(fresh.result.current.pinned.map((entry) => entry.label)).toEqual([
      "Maya Trading",
      page.label,
    ])
    expect(fresh.result.current.recent[0]?.label).toBe("Maya Trading")
  })

  it("says whether a pin was added, already there or refused because the list is full", () => {
    signIn()
    const hook = renderHook(() => useNavMemory())
    let results: string[] = []
    act(() => {
      results = [hook.result.current.pin(page), hook.result.current.pin(page)]
      for (let index = 1; index < NAV_MEMORY_PINNED_MAX; index += 1)
        hook.result.current.pin({
          href: `/quotes/q${index}`,
          label: `Quote ${index}`,
          kind: "quote",
        })
      results.push(hook.result.current.pin(customer))
    })
    expect(results).toEqual(["added", "exists", "full"])
    expect(hook.result.current.isPinned(customer.href)).toBe(false)
  })

  it("reorders some pins among the places they hold, leaving the others in place", () => {
    signIn()
    const hook = renderHook(() => useNavMemory())
    const quote: NavMemoryEntry = {
      href: "/quotes/q1",
      label: "Q1",
      kind: "quote",
    }
    act(() => {
      for (const entry of [page, customer, quote, invoice])
        hook.result.current.pin(entry)
    })
    // A panel showing only the customer and the invoice swaps them; the page
    // and quote it does not show keep their places.
    act(() => {
      hook.result.current.orderPins([invoice.href, customer.href])
    })
    expect(hook.result.current.pinned.map((entry) => entry.href)).toEqual([
      page.href,
      invoice.href,
      quote.href,
      customer.href,
    ])
    act(() => {
      hook.result.current.orderPins([quote.href, "/unknown", page.href])
    })
    expect(hook.result.current.pinned.map((entry) => entry.href)).toEqual([
      quote.href,
      invoice.href,
      page.href,
      customer.href,
    ])
  })

  it("puts an unpinned entry back at its old place for Undo", () => {
    signIn()
    const hook = renderHook(() => useNavMemory())
    act(() => {
      for (const entry of [page, customer, invoice])
        hook.result.current.pin(entry)
      hook.result.current.renamePin(customer.href, "Maya")
    })
    const removed = hook.result.current.pinned[1]!
    act(() => {
      hook.result.current.unpin(customer.href)
    })
    act(() => {
      hook.result.current.restorePin(removed, 1)
      hook.result.current.restorePin(removed, 0)
    })
    expect(hook.result.current.pinned).toEqual([
      page,
      { ...customer, customLabel: "Maya" },
      invoice,
    ])
  })

  it("names pinned records, keeps the name through visits and pins, and never names pages", () => {
    const user = signIn()
    const hook = renderHook(() => useNavMemory())
    act(() => {
      hook.result.current.pin(page)
      hook.result.current.pin(customer)
      hook.result.current.recordVisit(customer)
      hook.result.current.renamePin(customer.href, "  Maya — wholesale  ")
      hook.result.current.renamePin(page.href, "My invoices")
    })
    expect(hook.result.current.pinned).toEqual([
      page,
      { ...customer, customLabel: "Maya — wholesale" },
    ])
    // Recent keeps the record's real name.
    expect(hook.result.current.recent[0]).toEqual(customer)
    act(() => {
      hook.result.current.recordVisit({ ...customer, label: "Maya Trading" })
      hook.result.current.pin({ ...customer, label: "Maya Trading" })
    })
    expect(hook.result.current.pinned[1]).toEqual({
      ...customer,
      label: "Maya Trading",
      customLabel: "Maya — wholesale",
    })
    act(() => {
      hook.result.current.renamePin(customer.href, "x".repeat(200))
    })
    expect(hook.result.current.pinned[1]?.customLabel).toHaveLength(
      NAV_MEMORY_LABEL_MAX
    )
    // The cap counts whole characters, so an emoji is never cut in half.
    act(() => {
      hook.result.current.renamePin(customer.href, "😀".repeat(200))
    })
    expect(
      Array.from(hook.result.current.pinned[1]?.customLabel ?? "")
    ).toEqual(Array.from("😀".repeat(NAV_MEMORY_LABEL_MAX)))
    // Blank, or the real name, restores the real name.
    act(() => {
      hook.result.current.renamePin(customer.href, "   ")
    })
    expect(hook.result.current.pinned[1]).toEqual({
      ...customer,
      label: "Maya Trading",
    })
    // A stored name on a page pin is dropped when read back.
    localStorage.setItem(
      storageKeyFor(user),
      JSON.stringify({ pinned: [{ ...page, customLabel: "Mine" }] })
    )
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: storageKeyFor(user) })
      )
    })
    expect(hook.result.current.pinned).toEqual([page])
  })

  it("keeps a pinned view with the name it was pinned with, lets it be renamed, and drops a view entry with no name", () => {
    const user = signIn()
    const overdue: NavMemoryEntry = {
      href: "/invoices?savedView=overdue",
      label: "Overdue invoices",
      kind: "view",
    }
    const hook = renderHook(() => useNavMemory())
    act(() => {
      hook.result.current.pin(page)
      hook.result.current.pin(overdue)
      hook.result.current.renamePin(overdue.href, "Late ones")
    })
    expect(hook.result.current.pinned).toEqual([
      page,
      { ...overdue, customLabel: "Late ones" },
    ])
    // It is read back from storage as a view, with both names.
    localStorage.setItem(
      storageKeyFor(user),
      JSON.stringify({
        pinned: [
          { ...overdue, customLabel: "Late ones" },
          { href: "/invoices?savedView=", label: "", kind: "view" },
          { href: "invoices?savedView=x", label: "No slash", kind: "view" },
        ],
      })
    )
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: storageKeyFor(user) })
      )
    })
    expect(hook.result.current.pinned).toEqual([
      { ...overdue, customLabel: "Late ones" },
    ])
    expect(hook.result.current.recent).toEqual([])
  })

  it("clears Recent, restores it for Undo behind anything opened since, and forgets one entry", () => {
    signIn()
    const hook = renderHook(() => useNavMemory())
    act(() => {
      hook.result.current.recordVisit(invoice)
      hook.result.current.recordVisit(customer)
    })
    let cleared: NavMemoryEntry[] = []
    act(() => {
      cleared = hook.result.current.clearRecent()
    })
    expect(cleared.map((entry) => entry.href)).toEqual([
      customer.href,
      invoice.href,
    ])
    expect(hook.result.current.recent).toEqual([])
    act(() => {
      hook.result.current.recordVisit(page)
      hook.result.current.restoreRecent(cleared)
    })
    expect(hook.result.current.recent.map((entry) => entry.href)).toEqual([
      page.href,
      customer.href,
      invoice.href,
    ])
    act(() => {
      hook.result.current.forgetRecent(customer.href)
    })
    expect(hook.result.current.recent.map((entry) => entry.href)).toEqual([
      page.href,
      invoice.href,
    ])
  })

  it("remembers closed groups and each phone dock's arrangement", () => {
    const user = signIn()
    const hook = renderHook(() => useNavMemory())
    expect(hook.result.current.isGroupOpen("recent")).toBe(true)
    expect(hook.result.current.dockLayout("sales")).toBeNull()
    act(() => {
      hook.result.current.setGroupOpen("recent", false)
      hook.result.current.setDockLayout("sales", {
        order: ["/quotes", "/invoices", "/quotes"],
        hidden: ["/customers"],
      })
    })
    expect(hook.result.current.isGroupOpen("recent")).toBe(false)
    expect(hook.result.current.dockLayout("sales")).toEqual({
      order: ["/quotes", "/invoices"],
      hidden: ["/customers"],
    })
    const stored = JSON.parse(localStorage.getItem(storageKeyFor(user)) ?? "{}")
    expect(stored.closedGroups).toEqual(["recent"])
    act(() => {
      hook.result.current.setGroupOpen("recent", true)
      hook.result.current.setDockLayout("sales", null)
    })
    expect(hook.result.current.isGroupOpen("recent")).toBe(true)
    expect(hook.result.current.dockLayout("sales")).toBeNull()
  })

  it("hides and shows Sell sections per person, keeping them hidden through visits", () => {
    const user = signIn()
    const hook = renderHook(() => useNavMemory())
    expect(hook.result.current.hiddenSell).toEqual([])
    act(() => {
      hook.result.current.setSellHidden("hot", true)
      hook.result.current.setSellHidden("cold", true)
      hook.result.current.setSellHidden("hot", true)
      hook.result.current.pin(page)
      hook.result.current.recordVisit(customer)
      hook.result.current.unpin(page.href)
    })
    expect(hook.result.current.hiddenSell).toEqual(["hot", "cold"])
    act(() => void hook.result.current.setSellHidden("hot", false))
    expect(hook.result.current.hiddenSell).toEqual(["cold"])
    expect(
      JSON.parse(localStorage.getItem(storageKeyFor(user))!)
    ).toMatchObject({
      hiddenSell: ["cold"],
    })

    localStorage.setItem(
      storageKeyFor(user),
      JSON.stringify({
        pinned: [],
        recent: [],
        hiddenSell: ["a", 4, "", "a", "b"],
      })
    )
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: storageKeyFor(user) })
      )
    })
    expect(hook.result.current.hiddenSell).toEqual(["a", "b"])

    signIn()
    hook.rerender()
    expect(hook.result.current.hiddenSell).toEqual([])
  })

  it("hides and shows panel rows and groups per person, and cleans stored ids", () => {
    const user = signIn()
    const hook = renderHook(() => useNavMemory())
    expect(hook.result.current.hiddenRows).toEqual([])
    expect(hook.result.current.isRowHidden("page:/today")).toBe(false)
    act(() => {
      hook.result.current.setRowHidden("page:/today", true)
      hook.result.current.setRowHidden("group:recent", true)
      hook.result.current.setRowHidden("page:/today", true)
      hook.result.current.recordVisit(customer)
    })
    expect(hook.result.current.hiddenRows).toEqual([
      "page:/today",
      "group:recent",
    ])
    expect(hook.result.current.isRowHidden("group:recent")).toBe(true)
    act(() => void hook.result.current.setRowHidden("page:/today", false))
    expect(hook.result.current.hiddenRows).toEqual(["group:recent"])
    expect(
      JSON.parse(localStorage.getItem(storageKeyFor(user))!)
    ).toMatchObject({ hiddenRows: ["group:recent"] })

    localStorage.setItem(
      storageKeyFor(user),
      JSON.stringify({
        pinned: [],
        recent: [],
        hiddenRows: ["page:/a", 4, "", "page:/a", "group:b"],
      })
    )
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: storageKeyFor(user) })
      )
    })
    expect(hook.result.current.hiddenRows).toEqual(["page:/a", "group:b"])

    // A stored value that is not a list is dropped; the cap holds.
    localStorage.setItem(
      storageKeyFor(user),
      JSON.stringify({ hiddenRows: "page:/a" })
    )
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: storageKeyFor(user) })
      )
    })
    expect(hook.result.current.hiddenRows).toEqual([])
    act(() => {
      for (let index = 0; index < NAV_MEMORY_HIDDEN_ROWS_MAX + 5; index += 1)
        hook.result.current.setRowHidden(`page:/${index}`, true)
    })
    expect(hook.result.current.hiddenRows).toHaveLength(
      NAV_MEMORY_HIDDEN_ROWS_MAX
    )
  })

  it("resets hidden rows, hidden Sell sections and closed groups, and puts them back", () => {
    signIn()
    const hook = renderHook(() => useNavMemory())
    act(() => {
      hook.result.current.setRowHidden("page:/today", true)
      hook.result.current.setRowHidden("group:sell", true)
      hook.result.current.setSellHidden("hot", true)
      hook.result.current.setGroupOpen("recent", false)
    })
    let snapshot: SidebarSnapshot | undefined
    act(() => {
      snapshot = hook.result.current.resetSidebar()
    })
    expect(snapshot).toEqual({
      hiddenSell: ["hot"],
      hiddenRows: ["page:/today", "group:sell"],
      closedGroups: ["recent"],
    })
    expect(hook.result.current.hiddenRows).toEqual([])
    expect(hook.result.current.hiddenSell).toEqual([])
    expect(hook.result.current.isGroupOpen("recent")).toBe(true)

    // A second reset has nothing to clear and returns an empty snapshot.
    act(() => {
      snapshot = hook.result.current.resetSidebar()
    })
    expect(snapshot).toEqual({
      hiddenSell: [],
      hiddenRows: [],
      closedGroups: [],
    })

    // Undo brings everything back, keeping what was hidden since.
    act(() => void hook.result.current.setRowHidden("page:/dashboard", true))
    act(() =>
      hook.result.current.restoreSidebar({
        hiddenSell: ["hot"],
        hiddenRows: ["page:/today", "group:sell"],
        closedGroups: ["recent"],
      })
    )
    expect(hook.result.current.hiddenRows).toEqual([
      "page:/dashboard",
      "page:/today",
      "group:sell",
    ])
    expect(hook.result.current.hiddenSell).toEqual(["hot"])
    expect(hook.result.current.isGroupOpen("recent")).toBe(false)
  })

  it("leaves pins, Recent and the phone dock alone when the sidebar is reset", () => {
    signIn()
    const hook = renderHook(() => useNavMemory())
    act(() => {
      hook.result.current.pin(page)
      hook.result.current.recordVisit(customer)
      hook.result.current.setDockLayout("sales", {
        order: ["/quotes"],
        hidden: ["/customers"],
      })
      hook.result.current.setRowHidden("page:/today", true)
    })
    act(() => {
      hook.result.current.resetSidebar()
    })
    expect(hook.result.current.pinned).toEqual([page])
    expect(hook.result.current.recent).toEqual([customer])
    expect(hook.result.current.dockLayout("sales")).toEqual({
      order: ["/quotes"],
      hidden: ["/customers"],
    })
    expect(hook.result.current.hiddenRows).toEqual([])
  })

  it("is empty while signed out and keeps lists separate per user and per shop", () => {
    const hook = renderHook(() => useNavMemory())
    expect(hook.result.current.pin(page)).toBe("unavailable")
    act(() => {
      hook.result.current.pin(page)
      hook.result.current.recordVisit(customer)
    })
    expect(hook.result.current.pinned).toEqual([])
    expect(hook.result.current.recent).toEqual([])
    expect(hook.result.current.isPinned(page.href)).toBe(false)
    expect(localStorage.length).toBe(0)

    const first = signIn("shop-1")
    hook.rerender()
    act(() => {
      hook.result.current.pin(page)
      hook.result.current.recordVisit(customer)
    })
    // Same person, another shop: nothing carries over.
    authState.user = {
      ...first,
      current_business: { business_id: "shop-2", display_name: "Second" },
    }
    hook.rerender()
    expect(hook.result.current.pinned).toEqual([])
    expect(hook.result.current.recent).toEqual([])
    act(() => {
      hook.result.current.pin(invoice)
    })
    // Another person in the first shop sees neither list.
    signIn("shop-1")
    hook.rerender()
    expect(hook.result.current.pinned).toEqual([])
    expect(hook.result.current.recent).toEqual([])
    // The first person's first-shop memory is still there.
    authState.user = first
    hook.rerender()
    expect(hook.result.current.pinned).toEqual([page])
    expect(hook.result.current.recent).toEqual([customer])
    expect(localStorage.getItem(storageKeyFor(first))).toContain(page.href)
  })

  it("drops malformed stored data, keeps the valid entries and works in memory when storage throws", () => {
    const user = signIn()
    localStorage.setItem(
      storageKeyFor(user),
      JSON.stringify({
        pinned: [
          page,
          { href: "no-leading-slash", label: "Bad", kind: "page" },
          { href: "/parties/x", label: "", kind: "customer" },
          { href: "/parties/y", label: "Odd kind", kind: "mystery" },
          "not-an-object",
          null,
          // Saved before the sheets: now opens the register's sheet.
          {
            href: "/parties/c1?from=customer",
            label: "Maya Stores",
            kind: "customer",
          },
          { ...customer, label: "Duplicate" },
          { href: "/parties/s1", label: "Gulf Parts", kind: "supplier" },
          // Saved with the device's full page: now opens the viewer's choice.
          { href: "/devices/d1", label: "IMEI 3567", kind: "device" },
        ],
        recent: "nope",
      })
    )
    const hook = renderHook(() => useNavMemory())
    expect(hook.result.current.pinned).toEqual([
      page,
      customer,
      { href: "/suppliers?supplier=s1", label: "Gulf Parts", kind: "supplier" },
      { href: "/devices?device=d1", label: "IMEI 3567", kind: "device" },
    ])
    expect(hook.result.current.recent).toEqual([])

    localStorage.setItem(storageKeyFor(user), "{not json")
    const broken = renderHook(() => useNavMemory())
    expect(broken.result.current.pinned).toEqual([])
    expect(broken.result.current.recent).toEqual([])

    localStorage.setItem(storageKeyFor(user), JSON.stringify([page]))
    const list = renderHook(() => useNavMemory())
    expect(list.result.current.pinned).toEqual([])
    hook.unmount()
    broken.unmount()
    list.unmount()

    signIn()
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked")
      },
      setItem: () => {
        throw new Error("blocked")
      },
      removeItem: () => {
        throw new Error("blocked")
      },
      clear: () => {
        throw new Error("blocked")
      },
      key: () => null,
      length: 0,
    })
    const blocked = renderHook(() => useNavMemory())
    expect(blocked.result.current.pinned).toEqual([])
    act(() => {
      blocked.result.current.pin(page)
      blocked.result.current.recordVisit(customer)
    })
    expect(blocked.result.current.pinned).toEqual([page])
    expect(blocked.result.current.recent).toEqual([customer])
  })

  it("updates every subscriber, including on storage events from other tabs", () => {
    const user = signIn()
    const first = renderHook(() => useNavMemory())
    const second = renderHook(() => useNavMemory())
    act(() => {
      first.result.current.pin(page)
    })
    expect(second.result.current.pinned).toEqual([page])
    act(() => {
      localStorage.setItem(
        storageKeyFor(user),
        JSON.stringify({ pinned: [invoice], recent: [] })
      )
      window.dispatchEvent(
        new StorageEvent("storage", { key: storageKeyFor(user) })
      )
    })
    expect(first.result.current.pinned).toEqual([invoice])
    expect(second.result.current.pinned).toEqual([invoice])
  })
})

describe("useRecordRecent", () => {
  it("records once per href after the record is known", () => {
    signIn()
    const memory = renderHook(() => useNavMemory())
    const hook = renderHook(
      ({ entry }: { entry: NavMemoryEntry | null }) => useRecordRecent(entry),
      { initialProps: { entry: null as NavMemoryEntry | null } }
    )
    expect(memory.result.current.recent).toEqual([])
    hook.rerender({ entry: invoice })
    hook.rerender({ entry: { ...invoice } })
    expect(memory.result.current.recent).toEqual([invoice])
    hook.rerender({ entry: customer })
    expect(memory.result.current.recent.map((entry) => entry.href)).toEqual([
      customer.href,
      invoice.href,
    ])
    // A changed label for the same href refreshes the stored label only.
    hook.rerender({ entry: { ...customer, label: "Maya Trading" } })
    expect(memory.result.current.recent[0]).toEqual({
      ...customer,
      label: "Maya Trading",
    })
    expect(memory.result.current.recent).toHaveLength(2)
  })
})

describe("pin targets", () => {
  it("offers the open record over the page under it, and the page again once the record closes", () => {
    signIn()
    const target = renderHook(() => useCurrentPinTarget())
    expect(target.result.current).toBeNull()
    const shell = renderHook(() => usePinTarget(page, PIN_TARGET_PAGE))
    expect(target.result.current).toEqual(page)
    const record = renderHook(() => useRecordRecent(customer))
    expect(target.result.current).toEqual(customer)
    record.unmount()
    expect(target.result.current).toEqual(page)
    shell.unmount()
    expect(target.result.current).toBeNull()
  })
})

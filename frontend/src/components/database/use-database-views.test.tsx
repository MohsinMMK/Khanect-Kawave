import { act, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { ApiRequestError } from "@/lib/http"
import { sessionRuntime } from "@/lib/session-runtime"
import type { ViewSets } from "@/lib/database-views"

import { columnHidden, makeView } from "./database-model"
import {
  flushDatabaseViewsForTests,
  resetDatabaseViewsForTests,
  retryHeldDatabaseViewsForTests,
} from "./database-views-store"
import { useDatabaseViews } from "./use-database-views"

const api = vi.hoisted(() => ({
  fetchViewSets: vi.fn(),
  saveViewSet: vi.fn(),
}))

const notices = vi.hoisted(() => ({
  toast: { error: vi.fn(), success: vi.fn() },
}))

vi.mock("@/lib/database-views", async (original) => ({
  ...(await original<typeof import("@/lib/database-views")>()),
  ...api,
}))
vi.mock("@/lib/toast", () => notices)

const KEY = "kawave.test.views.v1"
/** This browser's copy for the owner in shop A. */
const OWNER_COPY = `${KEY}@shop-a:u1`
const DEFAULTS = [makeView({ id: "all", name: "All", layout: "table" })]

const OWNER = {
  id: "u1",
  username: "owner",
  role: "owner" as const,
  current_business: { business_id: "shop-a", display_name: "Shop A" },
}

/** A set as the server sends it. */
function set(views: unknown[], version = 1) {
  return { views, version }
}

function serverHolds(sets: Partial<ViewSets>) {
  api.fetchViewSets.mockResolvedValue({
    personal: {},
    shared: {},
    can_share: false,
    ...sets,
  })
}

function show(key = KEY) {
  return renderHook(() => useDatabaseViews(key, DEFAULTS))
}

function names(result: { current: ReturnType<typeof useDatabaseViews> }) {
  return result.current.views.map((view) => view.name)
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  resetDatabaseViewsForTests()
  api.fetchViewSets.mockReset()
  api.saveViewSet.mockReset()
  api.saveViewSet.mockResolvedValue({ version: 1 })
  notices.toast.error.mockReset()
})

afterEach(() => {
  act(() => sessionRuntime.adopt(null, true))
})

describe("useDatabaseViews", () => {
  it("keeps views in this browser when nobody is signed in to a shop", () => {
    const { result } = show()
    expect(names(result)).toEqual(["All"])
    act(() => result.current.addView("board"))
    expect(names(result)).toEqual(["All", "Board"])
    expect(window.localStorage.getItem(KEY)).toContain('"Board"')
    expect(api.fetchViewSets).not.toHaveBeenCalled()
    expect(api.saveViewSet).not.toHaveBeenCalled()
  })

  it("shows the person's views from the server, then the shop's shared ones", async () => {
    act(() => sessionRuntime.adopt(OWNER, true))
    serverHolds({
      personal: { [KEY]: set([{ id: "mine", name: "Mine", layout: "list" }]) },
      shared: { [KEY]: set([{ id: "shop", name: "Shop", layout: "board" }]) },
    })
    const { result } = show()
    // Until they arrive the page's own views show.
    expect(names(result)).toEqual(["All"])
    await waitFor(() => expect(names(result)).toEqual(["Mine", "Shop"]))
    expect(result.current.views[1].shared).toBe(true)
    expect(result.current.views[0].shared).toBeUndefined()
    expect(api.fetchViewSets).toHaveBeenCalledTimes(1)
  })

  it("saves a change as the person's whole set, a moment later", async () => {
    act(() => sessionRuntime.adopt(OWNER, true))
    serverHolds({})
    const { result } = show()
    await waitFor(() => expect(api.fetchViewSets).toHaveBeenCalled())
    await act(async () => {})
    act(() => result.current.addView("list"))
    act(() => result.current.rename("Short"))
    expect(api.saveViewSet).not.toHaveBeenCalled()
    act(() => flushDatabaseViewsForTests())
    expect(api.saveViewSet).toHaveBeenCalledTimes(1)
    const [register, scope, views, expected] = api.saveViewSet.mock.calls[0]
    expect(register).toBe(KEY)
    expect(scope).toBe("personal")
    // No set existed yet.
    expect(expected).toBeNull()
    expect(views.map((view: { name: string }) => view.name)).toEqual([
      "All",
      "Short",
    ])
    // Nothing is left in the browser.
    expect(window.localStorage.getItem(KEY)).toBeNull()
  })

  it("carries this browser's old views over once", async () => {
    window.localStorage.setItem(
      KEY,
      JSON.stringify([{ id: "old", name: "Old", layout: "table" }])
    )
    act(() => sessionRuntime.adopt(OWNER, true))
    serverHolds({})
    const { result } = show()
    await waitFor(() => expect(names(result)).toEqual(["Old"]))
    await act(async () => flushDatabaseViewsForTests())
    expect(api.saveViewSet).toHaveBeenCalledWith(
      KEY,
      "personal",
      [expect.objectContaining({ id: "old", name: "Old" })],
      null,
      expect.anything()
    )
    await waitFor(() => expect(window.localStorage.getItem(KEY)).toBeNull())
  })

  it("lets the owner share a view with the shop and take it back", async () => {
    act(() => sessionRuntime.adopt(OWNER, true))
    serverHolds({
      can_share: true,
      personal: {
        [KEY]: set([
          { id: "a", name: "First", layout: "table" },
          { id: "b", name: "Second", layout: "list" },
        ]),
      },
    })
    const { result } = show()
    await waitFor(() => expect(names(result)).toEqual(["First", "Second"]))
    expect(result.current.canShare).toBe(true)

    act(() => result.current.setShared(true))
    expect(names(result)).toEqual(["Second", "First"])
    expect(result.current.active.shared).toBe(true)
    // A shared view has its own id, apart from anyone's own views.
    expect(result.current.active.id).not.toBe("a")
    await act(async () => flushDatabaseViewsForTests())
    expect(api.saveViewSet).toHaveBeenCalledWith(
      KEY,
      "personal",
      [expect.objectContaining({ name: "Second" })],
      1,
      expect.anything()
    )
    const shared = api.saveViewSet.mock.calls.find(
      ([, scope]) => scope === "shared"
    )
    expect(shared?.[2]).toEqual([expect.objectContaining({ name: "First" })])
    // Where a view is kept is not written inside it.
    expect(shared?.[2][0]).not.toHaveProperty("shared")

    api.saveViewSet.mockClear()
    act(() => result.current.setShared(false))
    expect(result.current.active.shared).toBe(false)
    await act(async () => flushDatabaseViewsForTests())
    // The version the share just saved.
    expect(api.saveViewSet).toHaveBeenCalledWith(
      KEY,
      "shared",
      [],
      1,
      expect.anything()
    )
  })

  it("gives the page's views back when the owner shares their only one", async () => {
    act(() => sessionRuntime.adopt(OWNER, true))
    serverHolds({ can_share: true })
    const { result } = show()
    await waitFor(() => expect(result.current.canShare).toBe(true))
    act(() => result.current.rename("Everything"))
    act(() => result.current.setShared(true))
    expect(names(result)).toEqual(["All", "Everything"])
    act(() => flushDatabaseViewsForTests())
    expect(api.saveViewSet).toHaveBeenCalledWith(
      KEY,
      "personal",
      [],
      null,
      expect.anything()
    )
  })

  it("keeps a shared view the owner's: others arrange it without saving", async () => {
    act(() => sessionRuntime.adopt({ ...OWNER, role: "cashier" }, true))
    serverHolds({
      shared: { [KEY]: set([{ id: "shop", name: "Shop", layout: "board" }]) },
    })
    const { result } = show()
    await waitFor(() => expect(names(result)).toEqual(["All", "Shop"]))
    act(() => result.current.select("shop"))
    expect(result.current.locked).toBe(true)

    act(() => result.current.toggleHidden("phone"))
    expect(result.current.active.hidden).toEqual(["phone"])
    act(() => result.current.rename("Mine now"))
    act(() => result.current.remove())
    act(() => result.current.setShared(false))
    act(() => result.current.setDefault())
    expect(names(result)).toEqual(["All", "Shop"])
    act(() => flushDatabaseViewsForTests())
    expect(api.saveViewSet).not.toHaveBeenCalled()

    // A copy is the person's own.
    act(() => result.current.duplicate())
    expect(names(result)).toEqual(["All", "Shop copy", "Shop"])
    expect(result.current.locked).toBe(false)
    act(() => flushDatabaseViewsForTests())
    expect(api.saveViewSet).toHaveBeenCalledTimes(1)
    expect(api.saveViewSet.mock.calls[0][1]).toBe("personal")
  })

  it("falls back to this browser when the server cannot be reached", async () => {
    act(() => sessionRuntime.adopt(OWNER, true))
    api.fetchViewSets.mockRejectedValue(new Error("offline"))
    window.localStorage.setItem(
      OWNER_COPY,
      JSON.stringify([{ id: "old", name: "Old", layout: "table" }])
    )
    const { result } = show()
    await waitFor(() => expect(names(result)).toEqual(["Old"]))
    act(() => result.current.addView("list"))
    expect(window.localStorage.getItem(OWNER_COPY)).toContain('"List"')
    expect(api.saveViewSet).not.toHaveBeenCalled()
  })

  it("never sends the Console's views to a shop", async () => {
    act(() => sessionRuntime.adopt(OWNER, true))
    serverHolds({})
    const key = "kawave.console.shops.views.v1"
    const { result } = show(key)
    act(() => result.current.addView("list"))
    expect(window.localStorage.getItem(key)).toContain('"List"')
    act(() => flushDatabaseViewsForTests())
    expect(api.saveViewSet).not.toHaveBeenCalled()
  })

  it("reads again for the next person who signs in", async () => {
    act(() => sessionRuntime.adopt(OWNER, true))
    serverHolds({
      personal: { [KEY]: set([{ id: "a", name: "Owner's", layout: "table" }]) },
    })
    const { result } = show()
    await waitFor(() => expect(names(result)).toEqual(["Owner's"]))
    serverHolds({
      personal: { [KEY]: set([{ id: "b", name: "Till's", layout: "list" }]) },
    })
    act(() =>
      sessionRuntime.adopt({ ...OWNER, id: "u2", role: "cashier" }, true)
    )
    await waitFor(() => expect(names(result)).toEqual(["Till's"]))
    expect(api.fetchViewSets).toHaveBeenCalledTimes(2)
  })

  it("names the version it replaces and keeps the one the server answers", async () => {
    act(() => sessionRuntime.adopt(OWNER, true))
    serverHolds({
      personal: { [KEY]: set([{ id: "a", name: "Mine", layout: "table" }], 4) },
    })
    api.saveViewSet.mockResolvedValue({ version: 5 })
    const { result } = show()
    await waitFor(() => expect(names(result)).toEqual(["Mine"]))
    act(() => result.current.rename("First"))
    await act(async () => flushDatabaseViewsForTests())
    expect(api.saveViewSet.mock.calls[0][3]).toBe(4)
    act(() => result.current.rename("Second"))
    await act(async () => flushDatabaseViewsForTests())
    expect(api.saveViewSet.mock.calls[1][3]).toBe(5)
  })

  it("keeps the person's change on a conflict, says why and saves it again on request", async () => {
    act(() => sessionRuntime.adopt(OWNER, true))
    serverHolds({
      personal: { [KEY]: set([{ id: "a", name: "Mine", layout: "table" }], 2) },
    })
    const { result } = show()
    await waitFor(() => expect(names(result)).toEqual(["Mine"]))
    api.saveViewSet.mockRejectedValueOnce(
      new ApiRequestError(
        "Your views changed on another device.",
        409,
        "conflict"
      )
    )
    serverHolds({
      personal: {
        [KEY]: set([{ id: "a", name: "From the phone", layout: "table" }], 3),
      },
    })
    act(() => result.current.rename("From the desk"))
    await act(async () => flushDatabaseViewsForTests())
    await waitFor(() => expect(api.fetchViewSets).toHaveBeenCalledTimes(2))
    await act(async () => {})
    // What the person sees stays, and they are told.
    expect(names(result)).toEqual(["From the desk"])
    expect(notices.toast.error).toHaveBeenCalledWith(
      "Your views changed on another device.",
      expect.anything()
    )
    // Held, not sent again on its own.
    await act(async () => flushDatabaseViewsForTests())
    expect(api.saveViewSet).toHaveBeenCalledTimes(1)
    await act(async () => retryHeldDatabaseViewsForTests())
    expect(api.saveViewSet).toHaveBeenCalledTimes(2)
    expect(api.saveViewSet.mock.calls[1][2]).toEqual([
      expect.objectContaining({ name: "From the desk" }),
    ])
    expect(api.saveViewSet.mock.calls[1][3]).toBe(3)
  })

  it("says when a save fails and sends the latest change after", async () => {
    act(() => sessionRuntime.adopt(OWNER, true))
    serverHolds({})
    const { result } = show()
    await waitFor(() => expect(api.fetchViewSets).toHaveBeenCalled())
    await act(async () => {})
    api.saveViewSet.mockRejectedValueOnce(
      new ApiRequestError("Service unavailable.", 0, "service_unavailable")
    )
    act(() => result.current.rename("One"))
    await act(async () => flushDatabaseViewsForTests())
    expect(notices.toast.error).toHaveBeenCalled()
    act(() => result.current.rename("Two"))
    await act(async () => flushDatabaseViewsForTests())
    expect(api.saveViewSet).toHaveBeenCalledTimes(2)
    expect(api.saveViewSet.mock.calls[1][2]).toEqual([
      expect.objectContaining({ name: "Two" }),
    ])
  })

  it("stops at the server's limits: 30 views, 60-character names", async () => {
    act(() => sessionRuntime.adopt(OWNER, true))
    serverHolds({
      personal: {
        [KEY]: set(
          Array.from({ length: 30 }, (_, index) => ({
            id: `v${index}`,
            name: `View ${index}`,
            layout: "table",
          }))
        ),
      },
    })
    const { result } = show()
    await waitFor(() => expect(result.current.views).toHaveLength(30))
    expect(result.current.canAddView).toBe(false)
    act(() => result.current.addView("list"))
    act(() => result.current.duplicate())
    expect(result.current.views).toHaveLength(30)
    expect(notices.toast.error).toHaveBeenCalled()

    act(() => result.current.rename("x".repeat(80)))
    expect(result.current.active.name).toHaveLength(60)
  })

  it("keeps a change made while the views are still being read", async () => {
    act(() => sessionRuntime.adopt(OWNER, true))
    let answer: (sets: ViewSets) => void = () => {}
    api.fetchViewSets.mockReturnValue(
      new Promise<ViewSets>((resolve) => {
        answer = resolve
      })
    )
    const { result } = show()
    act(() => result.current.addView("list"))
    expect(names(result)).toEqual(["All", "List"])
    await act(async () =>
      answer({
        personal: { [KEY]: set([{ id: "a", name: "Mine", layout: "table" }]) },
        shared: {},
        can_share: false,
      })
    )
    expect(names(result)).toEqual(["Mine", "List"])
    expect(result.current.active.name).toBe("List")
    await act(async () => flushDatabaseViewsForTests())
    expect(api.saveViewSet.mock.calls[0][2]).toEqual([
      expect.objectContaining({ name: "Mine" }),
      expect.objectContaining({ name: "List" }),
    ])
  })

  it("sends what waits with keepalive when the tab is hidden", async () => {
    act(() => sessionRuntime.adopt(OWNER, true))
    serverHolds({})
    const { result } = show()
    await waitFor(() => expect(api.fetchViewSets).toHaveBeenCalled())
    await act(async () => {})
    act(() => result.current.rename("Leaving"))
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden")
    try {
      void act(() => document.dispatchEvent(new Event("visibilitychange")))
    } finally {
      visibility.mockRestore()
    }
    expect(api.saveViewSet).toHaveBeenCalledWith(
      KEY,
      "personal",
      [expect.objectContaining({ name: "Leaving" })],
      null,
      { keepalive: true }
    )
  })

  it("reads again after a failed first read and makes the change made meanwhile on the server's views", async () => {
    vi.useFakeTimers()
    try {
      act(() => sessionRuntime.adopt(OWNER, true))
      api.fetchViewSets.mockRejectedValueOnce(new Error("offline"))
      serverHolds({
        personal: {
          [KEY]: set([{ id: "mine", name: "Mine", layout: "table" }], 7),
        },
      })
      const { result } = show()
      await act(async () => {})
      expect(api.fetchViewSets).toHaveBeenCalledTimes(1)
      // Kept in this browser while the server cannot be reached.
      act(() => result.current.addView("list"))
      expect(window.localStorage.getItem(OWNER_COPY)).toContain('"List"')
      await act(async () => vi.advanceTimersByTimeAsync(2_000))
      expect(api.fetchViewSets).toHaveBeenCalledTimes(2)
      expect(names(result)).toEqual(["Mine", "List"])
      // The browser copy gave way to the server's.
      expect(window.localStorage.getItem(OWNER_COPY)).toBeNull()
      await act(async () => flushDatabaseViewsForTests())
      expect(api.saveViewSet).toHaveBeenCalledTimes(1)
      const [, , views, expected] = api.saveViewSet.mock.calls[0]
      expect(expected).toBe(7)
      expect(views.map((view: { name: string }) => view.name)).toEqual([
        "Mine",
        "List",
      ])
    } finally {
      vi.useRealTimers()
    }
  })

  it("carries a change made while the read failed over once when the server has none", async () => {
    vi.useFakeTimers()
    try {
      act(() => sessionRuntime.adopt(OWNER, true))
      api.fetchViewSets
        .mockRejectedValueOnce(new Error("offline"))
        .mockRejectedValueOnce(new Error("offline"))
      serverHolds({})
      const { result } = show()
      await act(async () => {})
      act(() => result.current.addView("list"))
      // The second read fails too; the third, after a longer wait, works.
      await act(async () => vi.advanceTimersByTimeAsync(2_000))
      expect(api.fetchViewSets).toHaveBeenCalledTimes(2)
      await act(async () => vi.advanceTimersByTimeAsync(4_000))
      expect(api.fetchViewSets).toHaveBeenCalledTimes(3)
      expect(names(result)).toEqual(["All", "List"])
      await act(async () => flushDatabaseViewsForTests())
      expect(api.saveViewSet).toHaveBeenCalledTimes(1)
      const [, , views, expected] = api.saveViewSet.mock.calls[0]
      expect(expected).toBeNull()
      // Made once, not again over the carried copy.
      expect(views.map((view: { name: string }) => view.name)).toEqual([
        "All",
        "List",
      ])
    } finally {
      vi.useRealTimers()
    }
  })

  it("sends a set too large for keepalive plainly on leaving and keeps it here until saved", async () => {
    act(() => sessionRuntime.adopt(OWNER, true))
    serverHolds({})
    const { result } = show()
    await waitFor(() => expect(api.fetchViewSets).toHaveBeenCalled())
    await act(async () => {})
    let answer: (saved: { version: number }) => void = () => {}
    api.saveViewSet.mockReturnValueOnce(
      new Promise<{ version: number }>((resolve) => {
        answer = resolve
      })
    )
    const order = Array.from({ length: 7_000 }, (_, at) => `column-${at}`)
    act(() => result.current.update({ order }))
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden")
    try {
      void act(() => document.dispatchEvent(new Event("visibilitychange")))
    } finally {
      visibility.mockRestore()
    }
    expect(api.saveViewSet).toHaveBeenCalledTimes(1)
    expect(api.saveViewSet.mock.calls[0][4]).toEqual({ keepalive: false })
    // Kept for the next visit in case the page goes before it is saved.
    expect(window.localStorage.getItem("kawave.views.unsaved.v1")).toContain(
      "column-6999"
    )
    await act(async () => answer({ version: 3 }))
    expect(window.localStorage.getItem("kawave.views.unsaved.v1")).toBeNull()
  })

  it("never shows or carries one person's offline views to another on the same browser", async () => {
    act(() => sessionRuntime.adopt(OWNER, true))
    api.fetchViewSets.mockRejectedValue(new Error("offline"))
    const first = show()
    await act(async () => {})
    act(() => first.result.current.addView("list"))
    act(() => first.result.current.rename("Owner's own"))
    first.unmount()
    // Someone else signs in on this browser.
    const CASHIER = {
      ...OWNER,
      id: "u2",
      username: "till",
      role: "cashier" as const,
    }
    act(() => sessionRuntime.adopt(CASHIER, true))
    // While their own read fails, they see the page's views, not the owner's.
    const offline = show()
    await act(async () => {})
    expect(names(offline.result)).toEqual(["All"])
    offline.unmount()
    // Once it works, nothing of the owner's is carried over as theirs.
    resetDatabaseViewsForTests()
    serverHolds({})
    const online = show()
    await waitFor(() => expect(api.fetchViewSets).toHaveBeenCalled())
    await act(async () => {})
    expect(names(online.result)).toEqual(["All"])
    await act(async () => flushDatabaseViewsForTests())
    expect(api.saveViewSet).not.toHaveBeenCalled()
    // The owner's copy is still kept for the owner.
    expect(window.localStorage.getItem(OWNER_COPY)).toContain("Owner's own")
  })

  it("drops a set kept from a failed save on leaving once a later save works", async () => {
    act(() => sessionRuntime.adopt(OWNER, true))
    serverHolds({})
    const { result } = show()
    await waitFor(() => expect(api.fetchViewSets).toHaveBeenCalled())
    await act(async () => {})
    api.saveViewSet.mockRejectedValueOnce(
      new ApiRequestError("Service unavailable.", 503, "service_unavailable")
    )
    const order = Array.from({ length: 7_000 }, (_, at) => `column-${at}`)
    act(() => result.current.update({ order }))
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden")
    try {
      void act(() => document.dispatchEvent(new Event("visibilitychange")))
    } finally {
      visibility.mockRestore()
    }
    await act(async () => {})
    // The server failed: the set stays kept for the next visit.
    expect(window.localStorage.getItem("kawave.views.unsaved.v1")).toContain(
      "column-6999"
    )
    // A newer change saves; the older kept set must not come back over it.
    act(() => result.current.update({ order: ["name"] }))
    await act(async () => flushDatabaseViewsForTests())
    expect(api.saveViewSet).toHaveBeenCalledTimes(2)
    await act(async () => {})
    expect(window.localStorage.getItem("kawave.views.unsaved.v1")).toBeNull()
  })

  it("keeps a waiting change for its person and shop across a switch", async () => {
    act(() => sessionRuntime.adopt(OWNER, true))
    serverHolds({})
    const { result } = show()
    await waitFor(() => expect(api.fetchViewSets).toHaveBeenCalledTimes(1))
    await act(async () => {})
    act(() => result.current.rename("Shop A's"))
    // Another shop before the save went out: not sent there.
    act(() =>
      sessionRuntime.adopt(
        {
          ...OWNER,
          current_business: { business_id: "shop-b", display_name: "Shop B" },
        },
        true
      )
    )
    await waitFor(() => expect(api.fetchViewSets).toHaveBeenCalledTimes(2))
    await act(async () => flushDatabaseViewsForTests())
    expect(api.saveViewSet).not.toHaveBeenCalled()
    // Back in shop A, the change is sent.
    act(() => sessionRuntime.adopt(OWNER, true))
    await waitFor(() => expect(api.fetchViewSets).toHaveBeenCalledTimes(3))
    await act(async () => {})
    await act(async () => flushDatabaseViewsForTests())
    expect(api.saveViewSet).toHaveBeenCalledWith(
      KEY,
      "personal",
      [expect.objectContaining({ name: "Shop A's" })],
      null,
      expect.anything()
    )
  })
})

describe("replaceColumn", () => {
  const TWO = [
    makeView({
      id: "all",
      name: "All",
      layout: "table",
      order: ["phone", "group", "email"],
      hidden: ["email"],
    }),
    makeView({ id: "board", name: "Board", layout: "board" }),
  ]

  it("puts the new column in the old one's place in every view", () => {
    const { result } = renderHook(() =>
      useDatabaseViews("kawave.test.replace.v1", TWO)
    )
    act(() =>
      result.current.replaceColumn("group", "cp-1", [
        "phone",
        "group",
        "email",
        "cp-1",
      ])
    )
    const [all, board] = result.current.views
    expect(all.order).toEqual(["phone", "group", "cp-1", "email"])
    expect(all.hidden).toEqual(["email", "group"])
    // A view that never ordered its columns takes the page's order.
    expect(board.order).toEqual(["phone", "group", "cp-1", "email"])
    expect(board.hidden).toEqual(["group"])
  })

  it("shows the new column even when a view had hidden it", () => {
    const { result } = renderHook(() =>
      useDatabaseViews("kawave.test.replace.v2", TWO)
    )
    act(() => result.current.toggleHidden("cp-1"))
    act(() =>
      result.current.replaceColumn("group", "cp-1", ["phone", "group", "cp-1"])
    )
    expect(result.current.views[0].hidden).not.toContain("cp-1")
  })

  it("shows a stamp column by name and hides it again", () => {
    const { result } = renderHook(() =>
      useDatabaseViews("kawave.test.stamps.v1", TWO)
    )
    const stamp = { id: "stamp-created_at" }
    expect(columnHidden(stamp, result.current.active)).toBe(true)
    act(() => result.current.toggleHidden("stamp-created_at"))
    expect(result.current.active.shown).toEqual(["stamp-created_at"])
    expect(result.current.active.hidden).not.toContain("stamp-created_at")
    expect(columnHidden(stamp, result.current.active)).toBe(false)
    act(() => result.current.toggleHidden("stamp-created_at"))
    expect(columnHidden(stamp, result.current.active)).toBe(true)
  })
})

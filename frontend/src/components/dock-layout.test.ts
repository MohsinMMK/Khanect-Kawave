import { describe, expect, it } from "vite-plus/test"

import { arrangeDockTabs } from "@/components/dock-layout"

const tabs = (...hrefs: string[]) => hrefs.map((to) => ({ to }))
const hrefs = (items: { to: string }[]) => items.map((item) => item.to)
const never = () => false

describe("arrangeDockTabs", () => {
  it("keeps the default dock when nothing is saved", () => {
    const items = tabs("/a", "/b", "/c", "/d", "/e")
    const dock = arrangeDockTabs(items, null, never)
    expect(hrefs(dock.shown)).toEqual(["/a", "/b", "/c", "/d", "/e"])
    expect(dock.more).toEqual([])
  })

  it("hides default overflow until the person arranges it", () => {
    const items = tabs("/a", "/b", "/c", "/d")
    const dock = arrangeDockTabs(items, null, (item) => item.to === "/d")
    expect(hrefs(dock.shown)).toEqual(["/a", "/b", "/c"])
    expect(hrefs(dock.more)).toEqual(["/d"])
  })

  it("follows the saved order and hidden tabs", () => {
    const items = tabs("/a", "/b", "/c")
    const dock = arrangeDockTabs(
      items,
      { order: ["/c", "/a", "/b"], hidden: ["/a"] },
      never
    )
    expect(hrefs(dock.shown)).toEqual(["/c", "/b"])
    expect(hrefs(dock.more)).toEqual(["/a"])
    expect(dock.tabs.map((tab) => [tab.item.to, tab.hidden])).toEqual([
      ["/c", false],
      ["/a", true],
      ["/b", false],
    ])
  })

  it("keeps a place for More when asked, even with nothing in it", () => {
    const items = tabs("/a", "/b", "/c", "/d", "/e")
    const plain = arrangeDockTabs(items, null, never)
    expect(plain.showMore).toBe(false)
    const dock = arrangeDockTabs(items, null, never, { alwaysMore: true })
    expect(dock.showMore).toBe(true)
    expect(hrefs(dock.shown)).toEqual(["/a", "/b", "/c", "/d"])
    expect(hrefs(dock.more)).toEqual(["/e"])
    const small = arrangeDockTabs(tabs("/a", "/b"), null, never, {
      alwaysMore: true,
    })
    expect(small.showMore).toBe(true)
    expect(small.more).toEqual([])
  })

  it("drops tabs the person can no longer open and appends new ones", () => {
    const items = tabs("/a", "/b", "/new")
    const dock = arrangeDockTabs(
      items,
      { order: ["/gone", "/b", "/a"], hidden: ["/gone"] },
      (item) => item.to === "/new"
    )
    expect(hrefs(dock.shown)).toEqual(["/b", "/a"])
    // A tab the saved layout never knew takes its default place.
    expect(hrefs(dock.more)).toEqual(["/new"])
  })

  it("always keeps one tab in the dock", () => {
    const items = tabs("/a", "/b")
    const dock = arrangeDockTabs(
      items,
      { order: ["/b", "/a"], hidden: ["/a", "/b"] },
      never
    )
    expect(hrefs(dock.shown)).toEqual(["/b"])
    expect(hrefs(dock.more)).toEqual(["/a"])
  })

  it("never grows past the dock's room, leaving a place for More", () => {
    const items = tabs("/a", "/b", "/c", "/d", "/e", "/f")
    const dock = arrangeDockTabs(items, null, never)
    expect(hrefs(dock.shown)).toEqual(["/a", "/b", "/c", "/d"])
    expect(hrefs(dock.more)).toEqual(["/e", "/f"])
    expect(dock.tabs.find((tab) => tab.item.to === "/e")).toMatchObject({
      hidden: false,
      inMore: true,
    })
  })
})

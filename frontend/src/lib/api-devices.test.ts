import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import {
  DEVICE_IDS_PER_REQUEST,
  DEVICE_LEGACY_LIMIT,
  fetchAllDevices,
  fetchDevicesByIds,
} from "./api"

afterEach(() => {
  vi.unstubAllGlobals()
})

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  })

const device = (id: string) => ({ id, identifiers: [] })

describe("device list helpers", () => {
  it("answers a short list with one legacy request", async () => {
    const urls: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        urls.push(input)
        return json([device("d1")])
      })
    )

    const result = await fetchAllDevices({ status: "available" })

    expect(result).toEqual({ devices: [device("d1")], complete: true })
    expect(urls).toHaveLength(1)
    expect(urls[0]).toMatch(/\/api\/devices\?status=available$/)
  })

  it("reads every page past the legacy cap, with the filters on each page", async () => {
    const urls: string[] = []
    const capped = Array.from({ length: DEVICE_LEGACY_LIMIT }, (_, n) =>
      device(`d${n}`)
    )
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        urls.push(input)
        if (!input.includes("/api/devices/page")) return json(capped)
        const cursor = new URL(input, "http://shop.test").searchParams.get(
          "cursor"
        )
        if (!cursor)
          return json({
            items: [device("d1"), device("d2")],
            next_cursor: "d2",
          })
        return json({ items: [device("d3")], next_cursor: null })
      })
    )

    const result = await fetchAllDevices({
      status: "available",
      variant_id: "v1",
      location_id: "loc-main",
    })

    expect(result.complete).toBe(true)
    expect(result.devices.map((row) => row.id)).toEqual(["d1", "d2", "d3"])
    const pages = urls.slice(1)
    expect(pages).toHaveLength(2)
    for (const url of urls) {
      expect(url).toContain("status=available")
      expect(url).toContain("variant_id=v1")
      expect(url).toContain("location_id=loc-main")
    }
    for (const url of pages) {
      expect(url).toContain("/api/devices/page?")
      expect(url).toContain("limit=100")
    }
    expect(pages[1]).toContain("cursor=d2")
  })

  it("stops at the row limit and says the list is cut", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) =>
        input.includes("/api/devices/page")
          ? json({ items: [device("d1"), device("d2")], next_cursor: "d2" })
          : json([device("d1"), device("d2"), device("d3"), device("d4")])
      )
    )

    const result = await fetchAllDevices(
      { status: "available" },
      { maxRows: 3 }
    )

    expect(result.complete).toBe(false)
    expect(result.devices).toHaveLength(3)
  })

  it("looks up exactly the named devices in chunks, once each", async () => {
    const urls: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        urls.push(input)
        const ids =
          new URL(input, "http://shop.test").searchParams
            .get("ids")
            ?.split(",") ?? []
        return json(ids.map(device))
      })
    )
    const ids = Array.from(
      { length: DEVICE_IDS_PER_REQUEST + 1 },
      (_, n) => `dev-${n}`
    )

    const rows = await fetchDevicesByIds([...ids, "dev-0", ""])

    expect(rows.map((row) => row.id)).toEqual(ids)
    expect(urls).toHaveLength(2)
    expect(urls.every((url) => url.includes("/api/devices?ids="))).toBe(true)
    await expect(fetchDevicesByIds([])).resolves.toEqual([])
  })
})

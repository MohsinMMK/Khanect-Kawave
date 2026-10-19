import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { fetchDeviceWarranty, fetchWarrantySnapshotPage } from "./api"
import { ApiRequestError } from "./http"
import { keys } from "./query-keys"
import { businessQueryKey } from "./session-runtime"

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function lastFetchUrl(fetchMock: ReturnType<typeof vi.fn>): string {
  const call = fetchMock.mock.calls.at(-1)
  if (!call) throw new Error("fetch was not called")
  return String(call[0])
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("fetchWarrantySnapshotPage", () => {
  it("requests the bare snapshot page route without filters", async () => {
    const fetchMock = vi.fn(async () => json({ items: [], next_cursor: null }))
    vi.stubGlobal("fetch", fetchMock)

    await expect(fetchWarrantySnapshotPage({})).resolves.toEqual({
      items: [],
      next_cursor: null,
    })
    expect(lastFetchUrl(fetchMock)).toBe("/api/device-warranties/page")
  })

  it("URL-encodes search, status, opaque cursor and limit, and omits null cursor and absent filters", async () => {
    const fetchMock = vi.fn(async () =>
      json({
        items: [{ snapshot: { id: "w9" }, device: { id: "dev-9" } }],
        next_cursor: null,
      })
    )
    vi.stubGlobal("fetch", fetchMock)

    await fetchWarrantySnapshotPage({
      search: "imei 999 & scope%_~",
      status: "active",
      cursor: "2026-01-02T00:00:00+00:00~w9",
      limit: 25,
    })

    const url = new URL(lastFetchUrl(fetchMock), "http://local")
    expect(url.pathname).toBe("/api/device-warranties/page")
    expect(url.searchParams.get("search")).toBe("imei 999 & scope%_~")
    expect(url.searchParams.get("status")).toBe("active")
    expect(url.searchParams.get("cursor")).toBe("2026-01-02T00:00:00+00:00~w9")
    expect(url.searchParams.get("limit")).toBe("25")

    const emptyFetch = vi.fn(async () =>
      json({ items: [], next_cursor: "next" })
    )
    vi.stubGlobal("fetch", emptyFetch)

    await expect(
      fetchWarrantySnapshotPage({ status: "expired", cursor: null })
    ).resolves.toEqual({ items: [], next_cursor: "next" })

    const bare = new URL(lastFetchUrl(emptyFetch), "http://local")
    expect(bare.searchParams.get("status")).toBe("expired")
    expect(bare.searchParams.has("cursor")).toBe(false)
    expect(bare.searchParams.has("search")).toBe(false)
    expect(bare.searchParams.has("limit")).toBe(false)
  })
})

describe("fetchDeviceWarranty", () => {
  it("requests one warranty by its encoded id and returns the row shape", async () => {
    const record = {
      snapshot: { id: "w/1 a", device_id: "dev-1" },
      device: { id: "dev-1", identifiers: [] },
    }
    const fetchMock = vi.fn(async () => json(record))
    vi.stubGlobal("fetch", fetchMock)

    await expect(fetchDeviceWarranty("w/1 a")).resolves.toEqual(record)
    expect(lastFetchUrl(fetchMock)).toBe("/api/device-warranties/w%2F1%20a")
  })

  it("rejects a warranty the shop does not have as a 404", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json(
          {
            error: {
              code: "not_found",
              message: "This device warranty could not be found.",
            },
          },
          404
        )
      )
    )

    const failure = await fetchDeviceWarranty("w-missing").catch(
      (error: unknown) => error
    )
    expect(failure).toBeInstanceOf(ApiRequestError)
    expect((failure as ApiRequestError).status).toBe(404)
    expect((failure as ApiRequestError).code).toBe("not_found")
  })

  it("keys one warranty under the device-warranties prefix", () => {
    expect(keys.deviceWarranty("w-1")).toEqual(
      businessQueryKey(["device-warranties", "one", "w-1"] as const)
    )
    expect(keys.deviceWarranty("w-1")).not.toEqual(keys.deviceWarranty("w-2"))
  })
})

describe("warranty snapshot page keys", () => {
  it("scopes filtered pages under the device-warranties prefix and keeps devices and picker caches separate", () => {
    const filter = {
      scope: "devices",
      search: "serial-9",
      status: "active",
    } as const
    expect(keys.warrantyPages({ ...filter })).toEqual(
      businessQueryKey(["device-warranties", "pages", { ...filter }] as const)
    )
    const prefix = keys.deviceWarranties as readonly unknown[]
    const pageKey = keys.warrantyPages({ ...filter }) as readonly unknown[]
    expect(pageKey.slice(0, prefix.length)).toEqual([...prefix])
    expect(
      keys.warrantyPages({ scope: "devices", search: "a", status: "all" })
    ).not.toEqual(
      keys.warrantyPages({ scope: "devices", search: "b", status: "all" })
    )

    // Devices search "claim:active" with status "all" previously serialized
    // to the same string as picker search "all" with status "active".
    const devicesKey = keys.warrantyPages({
      scope: "devices",
      search: "claim:active",
      status: "all",
    })
    const pickerKey = keys.warrantyPages({
      scope: "claim",
      search: "all",
      status: "active",
    })
    expect(devicesKey).not.toEqual(pickerKey)
    for (const pageKey of [devicesKey, pickerKey] as const) {
      expect((pageKey as readonly unknown[]).slice(0, prefix.length)).toEqual([
        ...prefix,
      ])
    }
  })
})

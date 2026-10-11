import { QueryClient } from "@tanstack/react-query"
import { describe, expect, it, vi } from "vite-plus/test"

const api = vi.hoisted(() => ({
  fetchSettings: vi.fn(async () => ({})),
  fetchInventoryLocations: vi.fn(async () => []),
  fetchUsers: vi.fn(async () => []),
}))

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  ...api,
}))

import { prefetchSettings } from "./prefetch"

describe("prefetchSettings", () => {
  it("never asks for the owner-only staff list", async () => {
    await prefetchSettings(new QueryClient())
    expect(api.fetchSettings).toHaveBeenCalledTimes(1)
    expect(api.fetchInventoryLocations).toHaveBeenCalledTimes(1)
    expect(api.fetchUsers).not.toHaveBeenCalled()
  })
})

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { shopFrom } from "@/lib/business-type"
import type {
  AuthUser,
  OperationalAlert,
  RetailCapabilities,
  Role,
} from "@/lib/types"

import { navAttentionPaths, useNavAttention } from "./nav-attention"

const mocks = vi.hoisted(() => ({
  user: null as AuthUser | null,
  alerts: [] as OperationalAlert[],
  alertsFail: false,
  alertsFetches: 0,
  capabilities: {
    device_identity: true,
    trade_ins: true,
    warranties: true,
    immediate_services: true,
    delivery: false,
    table_service: false,
    rooms: false,
  } as RetailCapabilities,
}))

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: mocks.user,
    isLoading: false,
    isError: false,
  }),
}))

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  fetchOperationalAlerts: async () => {
    mocks.alertsFetches += 1
    if (mocks.alertsFail) throw new Error("down")
    return mocks.alerts
  },
  fetchSettings: async () => {
    const { shopSettingsFixture } =
      await import("@/test/shop-settings-fixtures")
    return shopSettingsFixture({ capabilities: mocks.capabilities })
  },
}))

function alert(id: string, count = 2): OperationalAlert {
  return {
    id,
    severity: "attention",
    title: id,
    description: id,
    count,
    action_label: id,
    action_href: "/",
  }
}

const everyAlert = [
  "open-till",
  "overdue-receivables",
  "reorder",
  "fulfillment",
  "warranty",
  "kitchen",
  "approved-quotes",
].map((id) => alert(id))

const allOn: RetailCapabilities = {
  device_identity: true,
  trade_ins: true,
  warranties: true,
  immediate_services: true,
  delivery: false,
  table_service: true,
  rooms: false,
}

describe("navAttentionPaths", () => {
  it("maps each alert to its page and ignores the till and fulfillment", () => {
    expect([...navAttentionPaths(everyAlert, "owner", allOn)].sort()).toEqual([
      "/kitchen",
      "/money",
      "/purchase-orders",
      "/quotes",
      "/warranties",
    ])
    expect(
      navAttentionPaths(
        [alert("open-till"), alert("fulfillment")],
        "owner",
        allOn
      ).size
    ).toBe(0)
  })

  it("holds overdue customer payments back from cashiers only", () => {
    const overdue = [alert("overdue-receivables")]
    for (const role of ["owner", "accountant"] as Role[]) {
      expect(navAttentionPaths(overdue, role, allOn).has("/money")).toBe(true)
    }
    expect(navAttentionPaths(overdue, "cashier", allOn).has("/money")).toBe(
      false
    )
  })

  it("keeps the kitchen and the server's books-only alerts for a cashier", () => {
    const paths = navAttentionPaths(everyAlert, "cashier", allOn)
    expect(paths.has("/kitchen")).toBe(true)
    expect(paths.has("/money")).toBe(false)
  })

  it("counts warranty claims only while the shop uses warranties", () => {
    const claims = [alert("warranty")]
    expect(
      navAttentionPaths(claims, "owner", { ...allOn, warranties: false }).size
    ).toBe(0)
    expect(navAttentionPaths(claims, "owner", allOn).has("/warranties")).toBe(
      true
    )
    // Settings not loaded yet: the default is on, like the rest of the app.
    expect(
      navAttentionPaths(claims, "owner", shopFrom(undefined).features).has(
        "/warranties"
      )
    ).toBe(true)
  })

  it("ignores unknown alerts, empty counts and a missing answer", () => {
    expect(navAttentionPaths([alert("surprise")], "owner", allOn).size).toBe(0)
    expect(navAttentionPaths([alert("reorder", 0)], "owner", allOn).size).toBe(
      0
    )
    expect(navAttentionPaths(undefined, "owner", allOn).size).toBe(0)
    expect(navAttentionPaths(everyAlert, undefined, allOn).size).toBe(0)
  })
})

describe("useNavAttention", () => {
  function wrapperWith(client: QueryClient) {
    return function Wrapper({ children }: { children: ReactNode }) {
      return (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      )
    }
  }

  function newClient() {
    return new QueryClient({ defaultOptions: { queries: { retry: false } } })
  }

  beforeEach(() => {
    mocks.user = { id: "1", username: "boss", role: "owner" }
    mocks.alerts = []
    mocks.alertsFail = false
    mocks.alertsFetches = 0
    mocks.capabilities = { ...allOn }
  })

  it("returns the pages with something waiting", async () => {
    mocks.alerts = [alert("reorder"), alert("open-till")]
    const { result } = renderHook(() => useNavAttention(), {
      wrapper: wrapperWith(newClient()),
    })
    await waitFor(() =>
      expect(result.current.has("/purchase-orders")).toBe(true)
    )
    expect(result.current.size).toBe(1)
  })

  it("drops warranty claims once the shop's settings turn warranties off", async () => {
    mocks.alerts = [alert("warranty")]
    mocks.capabilities = { ...allOn, warranties: false }
    const { result } = renderHook(() => useNavAttention(), {
      wrapper: wrapperWith(newClient()),
    })
    await waitFor(() => expect(mocks.alertsFetches).toBe(1))
    await waitFor(() => expect(result.current.size).toBe(0))
  })

  it("stays empty and quiet when the alerts cannot be read", async () => {
    mocks.alertsFail = true
    const { result } = renderHook(() => useNavAttention(), {
      wrapper: wrapperWith(newClient()),
    })
    await waitFor(() => expect(mocks.alertsFetches).toBe(1))
    expect(result.current.size).toBe(0)
  })

  it("asks nothing before sign-in or while the shop waits for access", async () => {
    mocks.alerts = [alert("reorder")]
    mocks.user = null
    const signedOut = renderHook(() => useNavAttention(), {
      wrapper: wrapperWith(newClient()),
    })
    expect(signedOut.result.current.size).toBe(0)

    mocks.user = {
      id: "1",
      username: "boss",
      role: "owner",
      current_business: {
        business_id: "b",
        display_name: "Shop",
        access_pending: true,
      },
    }
    renderHook(() => useNavAttention(), { wrapper: wrapperWith(newClient()) })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(mocks.alertsFetches).toBe(0)
  })
})

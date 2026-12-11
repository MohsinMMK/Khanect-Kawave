import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react"
import type { ReactNode } from "react"
import { describe, expect, it } from "vite-plus/test"

import {
  settingDefs,
  shortcutDefs,
} from "@/components/command-palette/shortcut-defs"
import { GettingStartedGuide } from "@/components/getting-started-guide"
import { navAttentionPaths } from "@/components/nav-attention"
import {
  canAccessDestination,
  dockDestinations,
  NAV_PANELS,
  panelDestinations,
} from "@/components/shell-nav"
import {
  capabilitiesError,
  capabilityLocked,
  shopTypeChoices,
} from "@/features/settings/shop-types"
import { shopFrom, useShop } from "@/lib/business-type"
import { keys } from "@/lib/query-keys"
import type { RetailCapabilities, Role, ShopSettings } from "@/lib/types"
import types from "@/test/business-types.json"
import {
  businessTypesFixture,
  shopSettingsFixture,
} from "@/test/shop-settings-fixtures"

// What each kind of shop shows, hides and refuses, written out by hand. A
// change to a shop type has to change this file too, so none changes a screen
// by accident. `business-types.json` is checked against the server's own list
// in `backend/src/domain`.

type Profile = ShopSettings["business_profile"]
/** A shop type, or the moment before the shop's settings arrive. */
type State = Profile | "loading"

const ROLES: Role[] = ["owner", "accountant", "cashier"]
const STATES: State[] = [
  "loading",
  "electronics",
  "general_retail",
  "restaurant",
  "cafe",
  "clothing",
  "hotel",
]
const SWITCHES = [
  "device_identity",
  "trade_ins",
  "warranties",
  "immediate_services",
  "delivery",
  "table_service",
  "rooms",
] as const

function settingsFor(state: State): ShopSettings | undefined {
  const type = types.find((entry) => entry.value === state)
  if (!type) return undefined
  return shopSettingsFixture({
    business_profile: type.value as Profile,
    capabilities: type.defaults,
  })
}

const choices = shopTypeChoices(businessTypesFixture)

/** Every mix of the seven switches. */
const everyMix = Array.from(
  { length: 128 },
  (_, bits) =>
    Object.fromEntries(
      SWITCHES.map((key, place) => [key, (bits & (1 << place)) !== 0])
    ) as RetailCapabilities
)

// ---- How this file asks the app. The expectations below never change. ----

function destinationShown(
  item: Parameters<typeof canAccessDestination>[0],
  role: Role,
  state: State
) {
  return canAccessDestination(item, role, shopFrom(settingsFor(state)).features)
}

function dockPaths(role: Role, state: State): string[] {
  const { features } = shopFrom(settingsFor(state))
  return (["sales", "purchasing", "inventory", "finance"] as const).flatMap(
    (section) =>
      dockDestinations(section, role, features).map((item) => item.to)
  )
}

function attentionPaths(role: Role, state: State): string[] {
  const alerts = ["kitchen", "warranty"].map((id) => ({
    id,
    severity: "attention" as const,
    title: id,
    description: id,
    count: 1,
    action_label: id,
    action_href: "/",
  }))
  return [
    ...navAttentionPaths(alerts, role, shopFrom(settingsFor(state)).features),
  ].sort()
}

function shortcutIds(role: Role, state: State): string[] {
  return shortcutDefs(role, shopFrom(settingsFor(state)).features).map(
    (item) => item.id
  )
}

function settingIds(role: Role, state: State): string[] {
  return settingDefs(
    role,
    shopFrom(settingsFor(state)).features,
    undefined,
    true
  ).map((item) => item.id)
}

function guide(role: Role, state: State): ReactNode {
  return (
    <GettingStartedGuide
      open
      onOpenChange={() => undefined}
      role={role}
      features={shopFrom(settingsFor(state)).features}
    />
  )
}

function useShopFacts() {
  const { features, type } = useShop()
  return { features, menu: type.menuCatalog && type.brandOptional }
}

function problem(profile: Profile, capabilities: RetailCapabilities) {
  const choice = choices.find((entry) => entry.value === profile)
  return capabilitiesError(choice, capabilities)?.replace(
    "settings.capabilities.",
    ""
  )
}

// ---- What the app has to answer. ----

/** Pages a role could open but this shop type leaves out. */
const HIDDEN_PAGES: Record<State, string[]> = {
  loading: ["/front-desk", "/housekeeping", "/kitchen", "/tables"],
  electronics: ["/front-desk", "/housekeeping", "/kitchen", "/tables"],
  general_retail: [
    "/devices",
    "/front-desk",
    "/housekeeping",
    "/kitchen",
    "/tables",
    "/trade-ins",
    "/warranties",
  ],
  restaurant: [
    "/devices",
    "/front-desk",
    "/housekeeping",
    "/trade-ins",
    "/warranties",
  ],
  cafe: [
    "/devices",
    "/front-desk",
    "/housekeeping",
    "/trade-ins",
    "/warranties",
  ],
  clothing: [
    "/devices",
    "/front-desk",
    "/housekeeping",
    "/kitchen",
    "/tables",
    "/trade-ins",
    "/warranties",
  ],
  hotel: ["/devices", "/kitchen", "/tables", "/trade-ins", "/warranties"],
}
const BOOKS_ONLY_PAGES = ["/trade-ins"]

describe("shop types", () => {
  it.each(STATES)("%s leaves out the same pages for every role", (state) => {
    const all = NAV_PANELS.flatMap(panelDestinations)
    for (const role of ROLES) {
      const hidden = all
        .filter((item) => item.roles.includes(role))
        .filter((item) => !destinationShown(item, role, state))
        .map((item) => item.to)
        .sort()
      const expected = HIDDEN_PAGES[state]
        .filter((to) => role !== "cashier" || !BOOKS_ONLY_PAGES.includes(to))
        .sort()
      expect(hidden, role).toEqual(expected)
      const dock = dockPaths(role, state)
      for (const to of expected) expect(dock, role).not.toContain(to)
      for (const to of ["/devices", "/warranties", "/kitchen"])
        expect(dock.includes(to), `${role} ${to}`).toBe(!expected.includes(to))
    }
  })

  it.each(STATES)("%s has the same attention dots", (state) => {
    const expected = {
      // The server leaves the kitchen alert out of a shop without tables.
      loading: ["/kitchen", "/warranties"],
      electronics: ["/kitchen", "/warranties"],
      general_retail: ["/kitchen"],
      restaurant: ["/kitchen"],
      cafe: ["/kitchen"],
      clothing: ["/kitchen"],
      hotel: ["/kitchen"],
    }[state]
    for (const role of ROLES)
      expect(attentionPaths(role, state), role).toEqual(expected)
  })

  it.each(STATES)("%s has the same palette rows", (state) => {
    const everyShortcut = shortcutIds("owner", "electronics")
    expect(
      everyShortcut.filter((id) => !shortcutIds("owner", state).includes(id))
    ).toEqual(
      ["general_retail", "restaurant", "cafe", "clothing", "hotel"].includes(
        state
      )
        ? ["start-trade-in"]
        : []
    )
    const owner = settingIds("owner", state)
    expect(owner.includes("settings-warranty")).toBe(
      state === "loading" || state === "electronics"
    )
    expect(owner.includes("settings-tables")).toBe(
      state === "restaurant" || state === "cafe"
    )
    expect(owner.includes("settings-rooms")).toBe(state === "hotel")
    expect(owner).not.toContain("settings-delivery-apps")
    expect(settingIds("accountant", state).includes("settings-warranty")).toBe(
      state === "loading" || state === "electronics"
    )
    expect(settingIds("cashier", state)).not.toContain("settings-warranty")
  })

  it.each(STATES)("%s has the same getting-started guide", async (state) => {
    const devices = state === "electronics" || state === "loading"
    const expected = {
      owner: devices ? ["Devices", "Trade-ins", "Warranties"] : [],
      accountant: devices ? ["Devices", "Trade-ins", "Warranties"] : [],
      cashier: devices ? ["Devices", "Warranties"] : [],
    }
    const wordsWithoutDevices = !devices
    for (const role of ["owner", "accountant", "cashier"] as const) {
      const router = createRouter({
        routeTree: createRootRoute({ component: () => guide(role, state) }),
        history: createMemoryHistory({ initialEntries: ["/"] }),
      })
      render(<RouterProvider router={router} />)
      await screen.findByText("Getting started")
      // Closed steps are not on the page at all.
      for (const step of [/Build your catalog/, /Handle exceptions/]) {
        const trigger = screen.queryByRole("button", { name: step })
        if (trigger) fireEvent.click(trigger)
      }
      const links = screen
        .getAllByRole("link", { hidden: true })
        .map((link) => link.textContent)
      expect(
        ["Devices", "Trade-ins", "Warranties"].filter((name) =>
          links.includes(name)
        ),
        role
      ).toEqual(expected[role])
      if (role !== "cashier") {
        expect(
          document.body.textContent?.includes("an accessory is counted")
        ).toBe(!wordsWithoutDevices)
      }
      cleanup()
    }
  })

  it.each(STATES)("%s reads the same switches on a screen", (state) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    })
    const settings = settingsFor(state)
    if (settings) client.setQueryData(keys.settings, settings)
    const { result } = renderHook(() => useShopFacts(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    })
    expect(result.current).toEqual({
      // Until settings arrive a shop shows what most shops use.
      features: settings?.capabilities ?? {
        device_identity: true,
        trade_ins: true,
        warranties: true,
        immediate_services: true,
        delivery: false,
        table_service: false,
        rooms: false,
      },
      menu: ["restaurant", "cafe", "hotel"].includes(state),
    })
  })

  it("offers every type the server lists, with its switches and locks", () => {
    expect(choices.map((type) => type.value)).toEqual(
      types.map((type) => type.value)
    )
    for (const type of types) {
      const choice = choices.find((entry) => entry.value === type.value)
      expect(choice?.defaults).toEqual(type.defaults)
      expect(SWITCHES.filter((key) => capabilityLocked(choice, key))).toEqual(
        type.locked
      )
      // Anyone who cannot turn a switch is told why.
      if (type.locked.length > 0) expect(choice?.lockedReason).toBeDefined()
    }
  })

  it("refuses the switches the server refuses, for the same reason", () => {
    for (const mix of everyMix) {
      const dangling =
        !mix.device_identity && (mix.trade_ins || mix.warranties)
          ? "needsIdentity"
          : undefined
      const context = JSON.stringify(mix)
      expect(problem("electronics", mix), context).toBe(
        mix.device_identity ? undefined : "electronicsNeedsIdentity"
      )
      expect(problem("general_retail", mix), context).toBe(dangling)
      expect(problem("restaurant", mix), context).toBe(
        mix.device_identity ? "restaurantNoDevices" : dangling
      )
      expect(problem("cafe", mix), context).toBe(
        mix.device_identity ? "cafeNoDevices" : dangling
      )
      expect(problem("clothing", mix), context).toBe(
        mix.device_identity ? "clothingNoDevices" : dangling
      )
      expect(problem("hotel", mix), context).toBe(
        mix.device_identity ? "hotelNoDevices" : dangling
      )
    }
  })
})

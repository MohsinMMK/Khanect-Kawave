import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import type { ReactNode } from "react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { keys } from "@/lib/query-keys"
import type { ShopSettings } from "@/lib/types"

import { ShopSection } from "./settings-shop"
import { logoFileError, shopInitial } from "./shop-logo-model"

const settings: ShopSettings = {
  shop_name: "Khanect POS",
  base_currency: "QAR",
  money_scale: 2,
  rounding_mode: "half_up",
  tax_treatment: "not_configured",
  tax_configured: false,
  tax_applied: false,
  tax_status: "not_configured",
  compliance_certified: false,
  not_legal_guidance: true,
  device_cost_method: "specific_identification",
  accessory_cost_method: "moving_weighted_average",
  accessory_cost_policy_status: "provisional",
  allow_retrospective_recosting: false,
  allow_backdated_posting: false,
  business_profile: "electronics",
  capabilities: {
    device_identity: true,
    trade_ins: true,
    warranties: true,
    immediate_services: true,
    delivery: false,
  },
  warranty_terms_text: "",
  warranty_duration_days: null,
  updated_at: "2026-10-08T00:00:00Z",
  business_address: "Street 12\nDoha",
  business_phone: null,
  business_email: "shop@example.test",
  configuration_version: 7,
  logo: null,
}

const logo = {
  asset_id: "asset-1",
  sha256: "abc123",
  mime: "image/png" as const,
  byte_size: 2048,
  width: 400,
  height: 120,
  uploaded_at: "2026-10-08T00:00:00Z",
}

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  })

type Call = { path: string; method: string; body: Record<string, unknown> }

/** Routes fetch calls; `respond` answers writes, GET returns `current()`. */
function stubFetch(
  respond: (call: Call) => Response | Promise<Response>,
  current: () => ShopSettings = () => settings
) {
  const calls: Call[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, options: RequestInit = {}) => {
      const method = options.method ?? "GET"
      if (method === "GET") return json(current())
      const call = {
        path,
        method,
        body: JSON.parse((options.body as string | undefined) ?? "{}"),
      }
      calls.push(call)
      return respond(call)
    })
  )
  return calls
}

async function setup(canEdit = true, initial: ShopSettings = settings) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  client.setQueryData(keys.settings, initial)
  const router = withRouter(
    <QueryClientProvider client={client}>
      <ShopSection settings={initial} canEdit={canEdit} />
    </QueryClientProvider>
  )
  await screen.findByRole("heading", { name: "Shop profile", level: 1 })
  return { client, router, user: userEvent.setup() }
}

/** The page links to Invoices & quotes, so it renders inside a router. */
function withRouter(page: ReactNode) {
  const rootRoute = createRootRoute()
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/settings/shop",
        component: () => page,
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/settings/$section",
        component: () => <p>Other settings page</p>,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/settings/shop"] }),
  })
  render(<RouterProvider router={router} />)
  return router
}

function pngFile(name = "logo.png") {
  return new File([new Uint8Array([137, 80, 78, 71])], name, {
    type: "image/png",
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("shop logo model", () => {
  it("pre-checks logo type and size", () => {
    expect(logoFileError({ type: "image/svg+xml", size: 10 })).toMatch(
      /PNG, JPEG or WebP/
    )
    expect(logoFileError({ type: "image/png", size: 256 * 1024 + 1 })).toMatch(
      /256 KB or smaller/
    )
    expect(logoFileError({ type: "image/png", size: 0 })).toMatch(/empty/)
    expect(logoFileError({ type: "image/webp", size: 256 * 1024 })).toBe(
      undefined
    )
  })

  it("uses the shop's first letter as the logo stand-in", () => {
    expect(shopInitial("  khanect")).toBe("K")
    expect(shopInitial("متجر الدوحة")).toBe("م")
    expect(shopInitial("   ")).toBe("")
  })
})

describe("Shop profile (legacy shop)", () => {
  it("lays out logo, name, contact and the example invoice from saved values", async () => {
    const { router, user } = await setup()
    const identity = screen.getByRole("group", { name: "Logo and name" })
    expect(within(identity).getByText("Logo")).toBeInTheDocument()
    expect(within(identity).getByLabelText("Shop name")).toHaveValue(
      "Khanect POS"
    )
    const contact = screen.getByRole("group", { name: "Contact details" })
    expect(within(contact).getByLabelText("Address")).toHaveValue(
      "Street 12\nDoha"
    )
    expect(screen.getByLabelText("Phone")).toHaveAttribute("dir", "ltr")
    expect(screen.getByLabelText("Email")).toHaveAttribute("dir", "ltr")
    expect(
      screen.getByText(
        "New invoices, quotes and receipts use these details. Ones already issued keep theirs."
      )
    ).toBeInTheDocument()
    const preview = screen.getByRole("region", { name: "Example invoice" })
    expect(within(preview).getAllByText("Khanect POS").length).toBeGreaterThan(
      0
    )
    expect(
      within(preview).getAllByText(/shop@example\.test/).length
    ).toBeGreaterThan(0)
    expect(screen.getByText("Example")).toBeInTheDocument()
    // No logo yet: the first letter stands in on the logo row.
    expect(screen.getAllByText("K").length).toBeGreaterThan(0)
    expect(
      screen.getByText("No logo. Documents show the shop name only.")
    ).toBeInTheDocument()
    // Nothing changed: the one save bar stays closed.
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()

    const link = screen.getByRole("link", {
      name: "See full invoice and quote preview",
    })
    expect(link).toHaveAttribute("href", "/settings/documents")
    await user.click(link)
    expect(await screen.findByText("Other settings page")).toBeInTheDocument()
    expect(router.state.location.pathname).toBe("/settings/documents")
  })

  it("outlines the part of the example a focused row prints on", async () => {
    const { user } = await setup()
    const preview = screen.getByRole("region", { name: "Example invoice" })
    const sheet = preview.querySelector("[data-paper]")
    expect(sheet).not.toHaveAttribute("data-highlight")
    await user.click(screen.getByLabelText("Shop name"))
    expect(sheet).toHaveAttribute("data-highlight", "header")
    await user.click(screen.getByLabelText("Phone"))
    expect(sheet).toHaveAttribute("data-highlight", "shop-contact")
    await user.click(document.body)
    expect(sheet).not.toHaveAttribute("data-highlight")
  })

  it("saves the name and contact details together in one request", async () => {
    const calls = stubFetch(({ body }) =>
      json({
        ...settings,
        ...body,
        business_phone: "+974 4400 0000",
        configuration_version: 8,
      })
    )
    const { client, user } = await setup()
    const name = screen.getByLabelText("Shop name")
    await user.clear(name)
    await user.type(name, "  Doha Mobiles ")
    await user.clear(screen.getByLabelText("Address"))
    await user.type(screen.getByLabelText("Address"), "Street 14")
    await user.type(screen.getByLabelText("Phone"), " +974 4400 0000 ")
    // The example shows the unsaved name straight away.
    expect(
      within(
        screen.getByRole("region", { name: "Example invoice" })
      ).getAllByText("Doha Mobiles").length
    ).toBeGreaterThan(0)
    expect(screen.getByText("3 unsaved changes")).toBeInTheDocument()
    expect(screen.getAllByRole("button", { name: "Save" })).toHaveLength(1)
    await user.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toEqual({
      path: "/api/settings",
      method: "PATCH",
      body: {
        shop_name: "Doha Mobiles",
        business_address: "Street 14",
        business_phone: " +974 4400 0000 ",
      },
    })
    expect(
      await screen.findByText(/Shop profile saved. New invoices, quotes/)
    ).toBeInTheDocument()
    // The draft adopts the server's trimmed phone, so nothing is unsaved.
    expect(screen.getByLabelText("Phone")).toHaveValue("+974 4400 0000")
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
    expect(
      client.getQueryData<ShopSettings>(keys.settings)?.business_phone
    ).toBe("+974 4400 0000")
  })

  it("discards the name and contact edits together", async () => {
    const calls = stubFetch(() => json(settings))
    const { user } = await setup()
    await user.type(screen.getByLabelText("Shop name"), " Two")
    await user.type(screen.getByLabelText("Phone"), "5555")
    expect(screen.getByText("2 unsaved changes")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Discard" }))
    expect(screen.getByLabelText("Shop name")).toHaveValue("Khanect POS")
    expect(screen.getByLabelText("Phone")).toHaveValue("")
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
    expect(calls).toHaveLength(0)
  })

  it("clears a contact detail with a blank value and checks the email first", async () => {
    const calls = stubFetch(({ body }) =>
      json({ ...settings, ...body, business_email: null })
    )
    const { user } = await setup()
    const email = screen.getByLabelText("Email")
    await user.clear(email)
    await user.type(email, "not-an-email")
    await user.click(screen.getByRole("button", { name: "Save" }))
    expect(
      screen.getByText("Enter a valid email address or leave it blank.")
    ).toBeInTheDocument()
    expect(calls).toHaveLength(0)
    expect(email).toHaveFocus()
    await user.clear(email)
    await user.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]?.body).toEqual({ business_email: "" })
  })

  it("uploads a logo as soon as a valid file is chosen", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:preview")
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockReturnValue(undefined)
    const calls = stubFetch(() =>
      json({ ...settings, logo, configuration_version: 8 })
    )
    const { user } = await setup()
    const input = screen.getByLabelText("Choose an image")
    await user.upload(
      input,
      new File([new Uint8Array(300 * 1024)], "big.png", { type: "image/png" })
    )
    expect(
      screen.getByText(/The logo must be 256 KB or smaller/)
    ).toBeInTheDocument()
    expect(calls).toHaveLength(0)

    await user.upload(input, pngFile())
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toEqual({
      path: "/api/settings/logo",
      method: "POST",
      body: {
        expected_version: 7,
        logo_base64: "iVBORw==",
        logo_mime: "image/png",
      },
    })
    expect(await screen.findByAltText("Current logo")).toHaveAttribute(
      "src",
      "/api/settings/logo?v=abc123"
    )
    expect(screen.getByText("PNG · 2 KB · 400 × 120 px")).toBeInTheDocument()
    expect(revoke).toHaveBeenCalledWith("blob:preview")
    expect(
      screen.getByText(/Saves as soon as you choose a file\./)
    ).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Replace logo" })
    ).toBeInTheDocument()
  })

  it("keeps a file that did not upload and retries it", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:preview")
    vi.spyOn(URL, "revokeObjectURL").mockReturnValue(undefined)
    let attempts = 0
    const calls = stubFetch(() => {
      attempts += 1
      return attempts === 1
        ? json({ error: { code: "internal", message: "Try later" } }, 500)
        : json({ ...settings, logo, configuration_version: 8 })
    })
    const { user } = await setup()
    await user.upload(screen.getByLabelText("Choose an image"), pngFile())
    expect(
      await screen.findByText("The logo was not changed")
    ).toBeInTheDocument()
    expect(screen.getByAltText("New logo preview")).toHaveAttribute(
      "src",
      "blob:preview"
    )
    expect(
      screen.getByText(/logo\.png · 1 KB · not uploaded yet/)
    ).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByAltText("Current logo")).toBeInTheDocument()
    expect(calls).toHaveLength(2)
    expect(calls[1]?.body).toEqual(calls[0]?.body)
  })

  it("offers the latest settings when the logo version is stale", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:preview")
    vi.spyOn(URL, "revokeObjectURL").mockReturnValue(undefined)
    let current: ShopSettings = settings
    const calls = stubFetch(
      ({ body }) =>
        body.expected_version === 7
          ? json(
              {
                error: {
                  code: "version_conflict",
                  message: "Changed",
                  details: { current_version: 9 },
                },
              },
              409
            )
          : json({ ...current, logo, configuration_version: 10 }),
      () => current
    )
    const { user } = await setup()
    await user.upload(screen.getByLabelText("Choose an image"), pngFile())
    expect(
      await screen.findByText("Shop profile changed elsewhere")
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Try again" })).toBeDisabled()
    current = { ...settings, configuration_version: 9 }
    await user.click(
      screen.getByRole("button", { name: "Load latest details" })
    )
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByAltText("Current logo")).toBeInTheDocument()
    expect(calls.map((call) => call.body.expected_version)).toEqual([7, 9])
  })

  it("removes the logo only after confirmation", async () => {
    const calls = stubFetch(() =>
      json({ ...settings, logo: null, configuration_version: 8 })
    )
    const { user } = await setup(true, { ...settings, logo })
    await user.click(screen.getByRole("button", { name: "Remove logo" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(
      within(dialog).getByText(/already saved or sent keep their logo/)
    ).toBeInTheDocument()
    await user.click(within(dialog).getByRole("button", { name: "Keep logo" }))
    expect(calls).toHaveLength(0)
    await user.click(screen.getByRole("button", { name: "Remove logo" }))
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Remove logo",
      })
    )
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toEqual({
      path: "/api/settings/logo",
      method: "DELETE",
      body: { expected_version: 7 },
    })
    expect(
      await screen.findByText(/No logo. Documents show the shop name only/)
    ).toBeInTheDocument()
  })

  it("shows the saved profile read-only to other roles", async () => {
    const fetch = vi.fn()
    vi.stubGlobal("fetch", fetch)
    await setup(false, { ...settings, logo })
    expect(screen.getByText("View only")).toBeInTheDocument()
    expect(
      screen.getByText(
        "Only the owner can change the shop profile. Your role can still view the saved details."
      )
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Shop name")).toBeDisabled()
    expect(screen.getByLabelText("Address")).toBeDisabled()
    expect(screen.getByLabelText("Phone")).toBeDisabled()
    expect(screen.getByLabelText("Email")).toBeDisabled()
    expect(screen.getByAltText("Current logo")).toHaveAttribute(
      "src",
      "/api/settings/logo?v=abc123"
    )
    expect(screen.queryByLabelText("Replace with another image")).toBeNull()
    expect(screen.queryByRole("button", { name: /Save/ })).toBeNull()
    expect(
      screen.queryByRole("button", { name: /(upload|replace|remove) logo/i })
    ).toBeNull()
    // The explanation stays reachable through its info button.
    expect(screen.getByRole("button", { name: "About Logo" })).toBeVisible()
    expect(fetch).not.toHaveBeenCalled()
  })
})

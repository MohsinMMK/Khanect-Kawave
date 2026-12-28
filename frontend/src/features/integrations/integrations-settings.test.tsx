import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { SettingsIntegrationsSection } from "@/features/settings/settings-integrations"
import { AppearanceProvider } from "@/lib/appearance-context"

import type { IntegrationsPage } from "./integrations-api"

/** Not like real ones on purpose. */
const SECRET = "test-secret-one"
const PASSWORD = "test password one"

type Call = { path: string; method: string; body: Record<string, unknown> }
type Reply = { status?: number; body: unknown }

const AT = "2026-12-28T09:00:00Z"
const app = {
  app_id: "app-1",
  kind: "key" as const,
  name: "Reports",
  scopes: ["sales.read"],
  redirect_uris: [],
  last4: "wxyz",
  previous_ends_at: null,
  expires_at: null,
  last_used_at: null,
  created_by_name: "Owner",
  created_at: AT,
}
const webhook = {
  endpoint_id: "hook-1",
  app_name: null,
  name: "Orders",
  url: "https://hooks.example.com/a/secret-part",
  events: ["sale.created"],
  header_names: ["authorization"],
  status: "stopped" as const,
  stopped_reason: "gone",
  failing_since: null,
  last_success_at: null,
  previous_ends_at: null,
  created_at: AT,
}

let page: IntegrationsPage
let calls: Call[]
let next: ((call: Call) => Reply) | null
/** Reads of the page fail while this is set. */
let unreadable = false

const refusal = (status: number, code: string): Reply => ({
  status,
  body: { error: { code, message: "Not right.", details: {} } },
})
const changes = () => calls.filter((call) => call.method !== "GET")

beforeEach(() => {
  page = {
    apps: [app],
    webhooks: [webhook],
    incoming: [],
    events: [
      { name: "sale.created", access: "sales.read" },
      { name: "customer.created", access: "customers.read" },
    ],
    api_url: "https://shop.example/api/v1",
    webhooks_ready: true,
  }
  calls = []
  next = null
  unreadable = false
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      const call = {
        path,
        method,
        body: init?.body ? JSON.parse(init.body as string) : {},
      }
      calls.push(call)
      const reply: Reply =
        method === "GET"
          ? unreadable
            ? refusal(403, "forbidden")
            : { body: page }
          : (next?.(call) ?? { body: page })
      return new Response(JSON.stringify(reply.body), {
        status: reply.status ?? 200,
        headers: { "Content-Type": "application/json" },
      })
    })
  )
})
afterEach(() => vi.unstubAllGlobals())

async function open(tab?: string) {
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AppearanceProvider>
        <SettingsIntegrationsSection />
      </AppearanceProvider>
    </QueryClientProvider>
  )
  await screen.findByRole("tab", { name: "API keys" })
  if (tab) await user.click(screen.getByRole("tab", { name: tab }))
  return user
}

const passwordField = () => screen.findByLabelText("Your password")

describe("Settings › Integrations", () => {
  it("makes a key after the password and shows it once", async () => {
    const user = await open()
    await user.click(screen.getByRole("button", { name: "Create key" }))
    const sheet = await screen.findByRole("dialog")
    await user.click(within(sheet).getByRole("button", { name: "Continue" }))
    expect(await within(sheet).findByText("Enter a name.")).toBeVisible()
    expect(within(sheet).getByText("Choose at least one.")).toBeVisible()

    await user.type(within(sheet).getByLabelText("Name"), "n8n")
    await user.click(
      within(sheet).getByRole("checkbox", { name: "Add and edit customers" })
    )
    await user.click(within(sheet).getByRole("button", { name: "Continue" }))
    // A wrong password asks again, and nothing else is lost.
    next = () => refusal(401, "unauthenticated")
    await user.type(await passwordField(), "not it")
    await user.click(within(sheet).getByRole("button", { name: "Create key" }))
    expect(await within(sheet).findByText("Not saved")).toBeVisible()
    expect(await passwordField()).toHaveValue("")

    next = () => ({ status: 201, body: { app, secret: SECRET } })
    await user.type(await passwordField(), PASSWORD)
    await user.click(within(sheet).getByRole("button", { name: "Create key" }))
    expect(await within(sheet).findByDisplayValue(SECRET)).toBeVisible()
    expect(changes().at(-1)).toMatchObject({
      path: "/api/integrations/apps",
      body: {
        kind: "key",
        name: "n8n",
        scopes: ["customers.read", "customers.write"],
        redirect_uris: [],
        expires_in_days: null,
        proof: { current_password: PASSWORD },
      },
    })
    await user.keyboard("{Escape}")
    expect(within(sheet).getByDisplayValue(SECRET)).toBeVisible()
    await user.click(within(sheet).getByRole("button", { name: "Done" }))
    await waitFor(() =>
      expect(screen.queryByDisplayValue(SECRET)).not.toBeInTheDocument()
    )
  })

  it("keeps a secret on screen when the page cannot be read again", async () => {
    const user = await open()
    await user.click(screen.getByRole("button", { name: "Create key" }))
    const sheet = await screen.findByRole("dialog")
    await user.type(within(sheet).getByLabelText("Name"), "n8n")
    await user.click(
      within(sheet).getByRole("checkbox", { name: "Add and edit customers" })
    )
    await user.click(within(sheet).getByRole("button", { name: "Continue" }))
    const reads = () => calls.filter((call) => call.method === "GET").length
    const before = reads()
    unreadable = true
    next = () => ({ status: 201, body: { app, secret: SECRET } })
    await user.type(await passwordField(), PASSWORD)
    await user.click(within(sheet).getByRole("button", { name: "Create key" }))
    await within(sheet).findByDisplayValue(SECRET)
    await waitFor(() => expect(reads()).toBeGreaterThan(before))
    await new Promise((settle) => setTimeout(settle, 50))
    expect(screen.getByDisplayValue(SECRET)).toBeVisible()
  })

  it("renames without the password", async () => {
    const user = await open()
    await user.click(
      screen.getByRole("button", { name: "Actions for Reports" })
    )
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }))
    const sheet = await screen.findByRole("dialog")
    const name = within(sheet).getByLabelText("Name")
    await user.clear(name)
    await user.type(name, "Reports 2")
    next = () => ({ body: app })
    await user.click(within(sheet).getByRole("button", { name: "Save" }))
    await waitFor(() => expect(changes()).toHaveLength(1))
    expect(changes()[0]).toMatchObject({
      path: "/api/integrations/apps/app-1/update",
      body: { name: "Reports 2", scopes: ["sales.read"] },
    })
    expect(changes()[0].body).not.toHaveProperty("proof")
  })

  it("keeps saved headers when an address changes, and never shows the whole address in the list", async () => {
    const user = await open("Webhooks")
    expect(screen.getByText("hooks.example.com")).toBeVisible()
    expect(screen.queryByText(/secret-part/)).not.toBeInTheDocument()
    expect(
      screen.getByText(/The address said it is no longer used\./)
    ).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Actions for Orders" }))
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }))
    const sheet = await screen.findByRole("dialog")
    const url = within(sheet).getByLabelText("Address to send to")
    await user.clear(url)
    await user.type(url, "https://other.example/in")
    await user.click(within(sheet).getByRole("button", { name: "Continue" }))
    await user.type(await passwordField(), PASSWORD)
    next = () => ({ body: webhook })
    await user.click(within(sheet).getByRole("button", { name: "Save" }))
    await waitFor(() => expect(changes()).toHaveLength(1))
    expect(changes()[0].body).toMatchObject({
      url: "https://other.example/in",
      proof: { current_password: PASSWORD },
    })
    expect(changes()[0].body).not.toHaveProperty("headers")
  })

  it("offers no webhook to add while webhooks are not set up", async () => {
    page = { ...page, webhooks: [], webhooks_ready: false }
    await open("Webhooks")
    expect(
      screen.getByText("Webhooks are not available right now.")
    ).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Add webhook" })
    ).not.toBeInTheDocument()
  })
})

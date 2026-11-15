import { useState } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { RenderDocument } from "@/lib/render-document"
import type { DocumentView, InvoiceShareLink } from "@/lib/types"
import {
  shareLinkMessage,
  shareLinkUsage,
  whatsAppShareUrl,
} from "./invoice-followup"
import { SendReminderDialog } from "./send-reminder-dialog"
import { ShareLinkDialog } from "./share-link-dialog"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function failure(status: number, code: string) {
  return json({ error: { code, message: code } }, status)
}

function invoice(overrides: Partial<DocumentView> = {}): DocumentView {
  return {
    id: "sale-1",
    doc_type: "sale",
    status: "posted",
    doc_number: "SI-1",
    period_id: "p1",
    party_id: "customer-1",
    originating_document_id: null,
    linked_document_id: null,
    currency: "QAR",
    memo: "",
    offset_amount: null,
    posted_at: "2026-10-01T09:00:00Z",
    journal_id: "j1",
    tax_status: "not_configured",
    tax_applied: false,
    lines: [],
    journal_lines: [],
    settlements: [],
    original_on_account: "100.00",
    render_document: {
      issuer: { name: "Pearl", address: null, phone: null, email: null },
      customer: {
        name: "Maya Stores",
        address: null,
        phone: null,
        email: "billing@maya.test",
      },
      terms: { payment_terms_days: 14, due_on: "2026-10-15", provenance: "x" },
    } as RenderDocument,
    render_document_sha256: "a".repeat(64),
    ...overrides,
  }
}

type Call = { url: string; method: string; body: unknown }

function stubFetch(
  handler: (call: Call, calls: Call[]) => Response | Promise<Response>
) {
  const calls: Call[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const call = {
        url: String(input),
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
      }
      calls.push(call)
      return handler(call, calls)
    })
  )
  return calls
}

function withClient(children: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

function ReminderHarness({
  document = invoice(),
}: {
  document?: DocumentView
}) {
  const [open, setOpen] = useState(true)
  return (
    <>
      <p>{open ? "Dialog open" : "Dialog closed"}</p>
      <SendReminderDialog
        document={document}
        open={open}
        onOpenChange={setOpen}
        outstanding="60.00"
      />
    </>
  )
}

const reminderResult = {
  id: "reminder-1",
  document_id: "sale-1",
  delivery_id: "delivery-1",
  recipient_email: "maya@shop.test",
  outstanding_amount: "60.00",
  due_on: "2026-10-15",
  message: null,
  created_at: "2026-10-08T09:00:00Z",
  created_by_name: "Sara",
  delivery_status: "queued",
  replayed: false,
}

const reminderPosts = (calls: Call[]) =>
  calls.filter(
    (call) => call.method === "POST" && call.url.endsWith("/reminders")
  )

describe("SendReminderDialog", () => {
  it("prefills the customer's or frozen email, previews the summary and queues the reminder", async () => {
    const calls = stubFetch((call) => {
      if (call.url === "/api/parties/customer-1")
        return json({ id: "customer-1", email: "maya@shop.test" })
      if (call.url.endsWith("/reminders") && call.method === "GET")
        return json([
          {
            ...reminderResult,
            recipient_email: "old@shop.test",
            delivery_status: "suppressed",
          },
        ])
      if (call.url.endsWith("/reminders")) return json(reminderResult, 201)
      return failure(404, "not_found")
    })
    const user = userEvent.setup()
    render(withClient(<ReminderHarness />))
    const dialog = await screen.findByRole("dialog", {
      name: "Send payment reminder",
    })
    const recipient = within(dialog).getByLabelText("Recipient email")
    await waitFor(() => expect(recipient).toHaveValue("maya@shop.test"))
    expect(
      within(dialog).getByText(/The amount and due date are fixed/)
    ).toBeVisible()
    await user.type(
      within(dialog).getByLabelText("Message (optional)"),
      "  Thank you!  "
    )
    const preview = within(dialog).getByRole("region", {
      name: "Email summary",
    })
    expect(preview).toHaveTextContent("Invoice SI-1")
    expect(preview).toHaveTextContent("Still owed now: QAR 60.00")
    expect(preview).toHaveTextContent("Due 15 Oct 2026")
    expect(preview).toHaveTextContent("Thank you!")
    expect(
      await within(dialog).findByText(
        (_, element) =>
          element?.tagName === "P" &&
          Boolean(
            element.textContent?.startsWith("Last reminder: old@shop.test")
          )
      )
    ).toHaveTextContent("Not sent (paid or the balance changed)")
    await user.click(
      within(dialog).getByRole("button", { name: "Send reminder" })
    )
    expect(await screen.findByText("Dialog closed")).toBeInTheDocument()
    expect(reminderPosts(calls)).toHaveLength(1)
    expect(reminderPosts(calls)[0].body).toEqual({
      idempotency_key: expect.stringMatching(/^payment-reminder-/),
      recipient_email: "maya@shop.test",
      message: "Thank you!",
    })
    cleanup()

    // Without the customer profile the frozen invoice email is used.
    stubFetch((call) =>
      call.url === "/api/parties/customer-1"
        ? failure(403, "forbidden")
        : json([])
    )
    render(withClient(<ReminderHarness />))
    const fallback = await screen.findByRole("dialog")
    await waitFor(() =>
      expect(within(fallback).getByLabelText("Recipient email")).toHaveValue(
        "billing@maya.test"
      )
    )
  })

  it("retries an uncertain reminder with the identical request and key", async () => {
    const calls = stubFetch((call, all) => {
      if (call.method === "POST")
        return reminderPosts(all).length === 1
          ? failure(503, "unavailable")
          : json({ ...reminderResult, replayed: true })
      return call.url === "/api/parties/customer-1"
        ? json({ id: "customer-1", email: "maya@shop.test" })
        : json([])
    })
    const user = userEvent.setup()
    render(withClient(<ReminderHarness />))
    const dialog = await screen.findByRole("dialog")
    await waitFor(() =>
      expect(within(dialog).getByLabelText("Recipient email")).toHaveValue(
        "maya@shop.test"
      )
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Send reminder" })
    )
    expect(
      await within(dialog).findByText(
        /We couldn't confirm this was sent. Try again — it won't be sent twice./
      )
    ).toBeInTheDocument()
    expect(within(dialog).getByLabelText("Recipient email")).toBeDisabled()
    expect(
      within(dialog).getByRole("button", { name: "Cancel" })
    ).toBeDisabled()
    await user.click(within(dialog).getByRole("button", { name: "Try again" }))
    expect(await screen.findByText("Dialog closed")).toBeInTheDocument()
    const [first, second] = reminderPosts(calls)
    expect(second.body).toEqual(first.body)
  })

  it("explains a reminder sent too soon and starts a new request after an edit", async () => {
    const calls = stubFetch((call, all) => {
      if (call.method === "POST")
        return reminderPosts(all).length === 1
          ? json(
              {
                error: {
                  code: "reminder_too_soon",
                  message:
                    "A reminder was already sent to this address in the last hour.",
                },
              },
              409
            )
          : json(reminderResult, 201)
      return json([])
    })
    const user = userEvent.setup()
    render(
      withClient(<ReminderHarness document={invoice({ party_id: null })} />)
    )
    const dialog = await screen.findByRole("dialog")
    const recipient = within(dialog).getByLabelText("Recipient email")
    await waitFor(() => expect(recipient).toHaveValue("billing@maya.test"))
    await user.click(
      within(dialog).getByRole("button", { name: "Send reminder" })
    )
    // The server's reason first, then the next step once.
    expect(
      await within(dialog).findByText(
        "A reminder was already sent to this address in the last hour."
      )
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText("Try again later or choose another recipient.")
    ).toBeInTheDocument()
    const send = within(dialog).getByRole("button", { name: "Send reminder" })
    expect(send).toBeDisabled()
    await user.clear(recipient)
    await user.type(recipient, "accounts@maya.test")
    expect(send).toBeEnabled()
    await user.click(send)
    expect(await screen.findByText("Dialog closed")).toBeInTheDocument()
    const [first, second] = reminderPosts(calls)
    expect(second.body).toMatchObject({ recipient_email: "accounts@maya.test" })
    expect(
      (second.body as { idempotency_key: string }).idempotency_key
    ).not.toBe((first.body as { idempotency_key: string }).idempotency_key)
  })

  it("asks for a recipient and keeps sending blocked once the invoice is no longer eligible", async () => {
    const calls = stubFetch((call) =>
      call.method === "POST" ? failure(409, "reminder_not_eligible") : json([])
    )
    const user = userEvent.setup()
    render(
      withClient(<ReminderHarness document={invoice({ party_id: null })} />)
    )
    const dialog = await screen.findByRole("dialog")
    const recipient = within(dialog).getByLabelText("Recipient email")
    await waitFor(() => expect(recipient).toHaveValue("billing@maya.test"))
    await user.clear(recipient)
    await user.click(
      within(dialog).getByRole("button", { name: "Send reminder" })
    )
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Enter the recipient email."
    )
    expect(recipient).toHaveFocus()
    expect(reminderPosts(calls)).toHaveLength(0)
    await user.type(recipient, "billing@maya.test")
    await user.click(
      within(dialog).getByRole("button", { name: "Send reminder" })
    )
    expect(
      await within(dialog).findByText(/Nothing is still owed on this invoice/)
    ).toBeInTheDocument()
    await user.type(within(dialog).getByLabelText("Message (optional)"), "x")
    expect(
      within(dialog).getByRole("button", { name: "Send reminder" })
    ).toBeDisabled()
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }))
    expect(await screen.findByText("Dialog closed")).toBeInTheDocument()
  })
})

function link(overrides: Partial<InvoiceShareLink> = {}): InvoiceShareLink {
  return {
    id: "link-1",
    document_id: "sale-1",
    state: "active",
    created_at: "2026-10-08T09:00:00Z",
    expires_at: "2026-11-07T09:00:00Z",
    created_by_name: "Sara",
    revoked_at: null,
    revoked_by_name: null,
    first_viewed_at: null,
    last_viewed_at: null,
    view_count: 0,
    download_count: 0,
    last_downloaded_at: null,
    ...overrides,
  }
}

const URL_1 = "https://shop.example/i/business-1/sale-1#token=secret-1"

function ShareHarness() {
  const [open, setOpen] = useState(true)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Reopen
      </button>
      <ShareLinkDialog
        document={invoice()}
        open={open}
        onOpenChange={setOpen}
      />
    </>
  )
}

const createPosts = (calls: Call[]) =>
  calls.filter(
    (call) => call.method === "POST" && call.url.endsWith("/share-links")
  )

describe("ShareLinkDialog", () => {
  it("creates a link with the chosen expiry and shows its address once with Copy and WhatsApp", async () => {
    let listed: InvoiceShareLink[] = []
    const calls = stubFetch((call) => {
      if (call.method === "POST") {
        listed = [link()]
        return json({ ...link(), url: URL_1, replayed: false }, 201)
      }
      return json(listed)
    })
    const user = userEvent.setup()
    // After setup: user-event installs its own clipboard stub.
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    })
    render(withClient(<ShareHarness />))
    const dialog = await screen.findByRole("dialog", {
      name: "Share invoice link",
    })
    expect(
      await within(dialog).findByText("No links created yet.")
    ).toBeInTheDocument()
    await user.click(within(dialog).getByLabelText("Expires after"))
    await user.click(await screen.findByRole("option", { name: "14 days" }))
    await user.click(
      within(dialog).getByRole("button", { name: "Create link" })
    )
    expect(await within(dialog).findByLabelText("Invoice link")).toHaveValue(
      URL_1
    )
    expect(createPosts(calls)[0].body).toEqual({
      idempotency_key: expect.stringMatching(/^invoice-share-link-/),
      expires_in_days: 14,
    })
    expect(
      within(dialog).getByText("Copy or share this link now")
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText(/It can't be shown again/)
    ).toBeInTheDocument()
    await user.click(within(dialog).getByRole("button", { name: "Copy link" }))
    expect(writeText).toHaveBeenCalledWith(URL_1)
    const whatsapp = within(dialog).getByRole("link", {
      name: "Share on WhatsApp",
    })
    expect(whatsapp).toHaveAttribute(
      "href",
      `https://wa.me/?text=${encodeURIComponent(`Invoice SI-1 from Pearl: ${URL_1}`)}`
    )
    expect(whatsapp).toHaveAttribute("rel", "noopener noreferrer")
    expect(await within(dialog).findByText("Active")).toBeInTheDocument()

    // Closing forgets the address; it is never shown again.
    await user.click(within(dialog).getByRole("button", { name: "Done" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await user.click(screen.getByRole("button", { name: "Reopen" }))
    const reopened = await screen.findByRole("dialog")
    expect(within(reopened).queryByLabelText("Invoice link")).toBeNull()
    expect(
      within(reopened).getByRole("button", { name: "Create link" })
    ).toBeInTheDocument()
  })

  it("puts WhatsApp first when opened from the WhatsApp chip", async () => {
    stubFetch((call) =>
      call.method === "POST"
        ? json({ ...link(), url: URL_1, replayed: false }, 201)
        : json([])
    )
    const user = userEvent.setup()
    render(
      withClient(
        <ShareLinkDialog
          document={invoice()}
          open
          via="whatsapp"
          onOpenChange={() => undefined}
        />
      )
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Send on WhatsApp",
    })
    await user.click(
      within(dialog).getByRole("button", { name: "Create link" })
    )
    const whatsapp = await within(dialog).findByRole("link", {
      name: "Share on WhatsApp",
    })
    const copy = within(dialog).getByRole("button", { name: "Copy link" })
    // WhatsApp comes first and carries the main look; Copy stays beside it.
    expect(
      whatsapp.compareDocumentPosition(copy) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(copy.className).toContain("border-input")
  })

  it("explains a replay without an address and offers revoke plus a new link", async () => {
    const calls = stubFetch((call, all) => {
      if (call.method === "POST" && call.url.endsWith("/revoke"))
        return json(link({ state: "revoked" }))
      if (call.method === "POST")
        return createPosts(all).length === 1
          ? failure(503, "unavailable")
          : createPosts(all).length === 2
            ? json({ ...link(), url: null, replayed: true })
            : json(
                { ...link({ id: "link-2" }), url: URL_1, replayed: false },
                201
              )
      return json([])
    })
    const user = userEvent.setup()
    render(withClient(<ShareHarness />))
    const dialog = await screen.findByRole("dialog")
    await user.click(
      within(dialog).getByRole("button", { name: "Create link" })
    )
    await user.click(
      await within(dialog).findByRole("button", {
        name: "Try again",
      })
    )
    expect(
      await within(dialog).findByText("Link created earlier")
    ).toBeInTheDocument()
    const [first, second] = createPosts(calls)
    expect(second.body).toEqual(first.body)
    await user.click(
      within(dialog).getByRole("button", {
        name: "Revoke and create a new link",
      })
    )
    expect(await within(dialog).findByLabelText("Invoice link")).toHaveValue(
      URL_1
    )
    expect(
      calls.some(
        (call) =>
          call.method === "POST" &&
          call.url === "/api/documents/sale-1/share-links/link-1/revoke"
      )
    ).toBe(true)
    const third = createPosts(calls)[2]
    expect(
      (third.body as { idempotency_key: string }).idempotency_key
    ).not.toBe((first.body as { idempotency_key: string }).idempotency_key)
  })

  it("lists existing links, revokes after confirmation and explains an invoice that can no longer be shared", async () => {
    let listed = [
      link({ view_count: 3, download_count: 1 }),
      link({
        id: "link-0",
        state: "revoked",
        revoked_at: "2026-10-05T09:00:00Z",
        revoked_by_name: "Omar",
        created_at: "2026-10-04T09:00:00Z",
      }),
      link({ id: "link-old", state: "expired", created_by_name: null }),
    ]
    const calls = stubFetch((call) => {
      if (call.method === "POST" && !call.url.endsWith("/revoke"))
        return failure(409, "share_link_not_eligible")
      if (call.method === "POST" && call.url.endsWith("/revoke")) {
        listed = listed.map((item) =>
          item.id === "link-1" ? { ...item, state: "revoked" } : item
        )
        return json(listed[0])
      }
      return json(listed)
    })
    const user = userEvent.setup()
    render(withClient(<ShareHarness />))
    const dialog = await screen.findByRole("dialog")
    const list = await within(dialog).findByRole("region", {
      name: "Existing links",
    })
    const items = await within(list).findAllByRole("listitem")
    expect(items).toHaveLength(3)
    expect(items[0]).toHaveTextContent("Active")
    expect(items[0]).toHaveTextContent("3 views · 1 PDF download")
    expect(items[0]).toHaveTextContent("by Sara")
    expect(items[1]).toHaveTextContent("Revoked")
    expect(items[1]).toHaveTextContent("by Omar")
    expect(items[2]).toHaveTextContent("Expired")
    expect(within(items[1]).queryByRole("button")).toBeNull()
    expect(within(items[2]).queryByRole("button")).toBeNull()
    await user.click(within(items[0]).getByRole("button", { name: /Revoke/ }))
    const confirm = await screen.findByRole("alertdialog", {
      name: "Revoke this link?",
    })
    await user.click(
      within(confirm).getByRole("button", { name: "Revoke link" })
    )
    await waitFor(() =>
      expect(
        calls.filter((call) => call.url.endsWith("/link-1/revoke"))
      ).toHaveLength(1)
    )
    await waitFor(() =>
      expect(within(list).queryByRole("button", { name: /Revoke/ })).toBeNull()
    )
    // An invoice that can no longer be shared says so.
    await user.click(
      within(dialog).getByRole("button", { name: "Create link" })
    )
    expect(
      await within(dialog).findByText(
        /Drafts and cancelled invoices can.t be shared/
      )
    ).toBeInTheDocument()
  })
})

describe("share link helpers", () => {
  it("builds the customer message, WhatsApp address and usage text", () => {
    const message = shareLinkMessage({
      documentNumber: "SI-1",
      businessName: "  ",
      url: "https://x/i/b/i#token=t",
    })
    expect(message).toBe("Invoice SI-1: https://x/i/b/i#token=t")
    expect(whatsAppShareUrl(message)).toBe(
      "https://wa.me/?text=Invoice%20SI-1%3A%20https%3A%2F%2Fx%2Fi%2Fb%2Fi%23token%3Dt"
    )
    expect(shareLinkUsage({ view_count: 1, download_count: 0 })).toBe(
      "1 view · 0 PDF downloads"
    )
  })
})

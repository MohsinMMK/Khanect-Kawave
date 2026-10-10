import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { DocumentDelivery } from "@/lib/document-delivery"
import type { RenderDocument } from "@/lib/render-document"
import type { DocumentView } from "@/lib/types"
import { DeliveryHistory } from "./delivery-history"
import { EmailDocumentDialog } from "./email-document-dialog"

function sale(
  customerEmail: string | null = "buyer@example.test"
): DocumentView {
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
    original_on_account: "0.00",
    render_document: {
      snapshot_version: 2,
      customer: {
        name: "Buyer at issue",
        email: customerEmail,
        address: null,
        phone: null,
      },
    } as RenderDocument,
    render_document_sha256: "a".repeat(64),
  }
}

function deliveryRecord(
  overrides: Partial<DocumentDelivery> = {}
): DocumentDelivery {
  return {
    id: "delivery-1",
    document_id: "sale-1",
    snapshot_version: 2,
    snapshot_checksum: "a".repeat(64),
    artifact_id: null,
    recipient: { email: "buyer@example.test", display_name: "Buyer" },
    version: 1,
    status: "queued",
    attempts: 0,
    max_attempts: 3,
    retry_at: null,
    provider_message_id: null,
    provider_accepted_at: null,
    delivered_confirmed_at: null,
    local_captured_at: null,
    last_error_code: null,
    created_at: "2026-10-02T10:00:00Z",
    updated_at: "2026-10-02T10:00:00Z",
    ...overrides,
  }
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function Harness({ document }: { document: DocumentView }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Email invoice
      </button>
      <EmailDocumentDialog
        document={document}
        open={open}
        onOpenChange={setOpen}
        defaults={{ template: "simple", paper: "thermal" }}
        onReload={async () => document}
      />
      <DeliveryHistory documentId={document.id} />
    </>
  )
}

function show(document = sale()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <Harness document={document} />
    </QueryClientProvider>
  )
}

afterEach(() => vi.unstubAllGlobals())

describe("EmailDocumentDialog", () => {
  it("queues a reviewed email for the issued snapshot and refreshes delivery history", async () => {
    const posts: unknown[] = []
    let records: DocumentDelivery[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          posts.push(JSON.parse(init.body as string))
          records = [deliveryRecord()]
          return json(records[0], 201)
        }
        return json(records)
      })
    )
    const user = userEvent.setup()
    show()
    expect(
      await screen.findByText("No email delivery requests are recorded.")
    ).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Email invoice" }))
    const dialog = await screen.findByRole("dialog", { name: "Email SI-1" })
    expect(within(dialog).getByLabelText("Recipient email")).toHaveValue(
      "buyer@example.test"
    )
    expect(within(dialog).getByLabelText("PDF style")).toHaveValue("simple")
    await user.selectOptions(within(dialog).getByLabelText("PDF paper"), "a4")
    await user.click(
      within(dialog).getByRole("button", { name: "Queue email" })
    )
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    expect(posts[0]).toMatchObject({
      expected_snapshot_version: 2,
      selection: { template: "simple", template_version: 1, paper: "a4" },
      recipient: {
        email: "buyer@example.test",
        display_name: "Buyer at issue",
      },
    })
    expect(await screen.findByText("Queued")).toBeVisible()
    expect(screen.getByText(/Buyer · buyer@example.test/)).toBeVisible()
  })

  it("asks for a recipient on a walk-in invoice without sending", async () => {
    const fetchMock = vi.fn(async () => json([]))
    vi.stubGlobal("fetch", fetchMock)
    const user = userEvent.setup()
    show(sale(null))
    await user.click(screen.getByRole("button", { name: "Email invoice" }))
    const dialog = await screen.findByRole("dialog")
    await user.click(
      within(dialog).getByRole("button", { name: "Queue email" })
    )
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Enter the recipient email before queuing delivery."
    )
    expect(
      fetchMock.mock.calls.some(
        (call) =>
          (call as unknown[] as [string, RequestInit?])[1]?.method === "POST"
      )
    ).toBe(false)
  })

  it("keeps an uncertain request open and retries only the identical command", async () => {
    const posts: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          posts.push(JSON.parse(init.body as string))
          return posts.length === 1
            ? json({ error: { code: "lost", message: "Response lost" } }, 503)
            : json(deliveryRecord(), 201)
        }
        return json([])
      })
    )
    const user = userEvent.setup()
    show()
    await user.click(screen.getByRole("button", { name: "Email invoice" }))
    const dialog = await screen.findByRole("dialog")
    await user.click(
      within(dialog).getByRole("button", { name: "Queue email" })
    )
    const retry = await within(dialog).findByRole("button", {
      name: "Retry original email request",
    })
    expect(within(dialog).getByRole("button", { name: "Back" })).toBeDisabled()
    expect(within(dialog).getByLabelText("Recipient email")).toBeDisabled()
    await user.keyboard("{Escape}")
    expect(screen.getByRole("dialog")).toBeInTheDocument()
    await user.click(retry)
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    expect(posts).toHaveLength(2)
    expect(posts[1]).toEqual(posts[0])
  })
})

describe("DeliveryHistory", () => {
  it("shows recorded states without claiming receipt and warns on uncertain sends", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json([
          deliveryRecord({ status: "provider_accepted" }),
          deliveryRecord({ id: "delivery-2", status: "uncertain" }),
        ])
      )
    )
    show()
    const history = await screen.findByRole("region", {
      name: "Delivery history",
    })
    expect(
      await within(history).findByText(
        "Accepted by email provider · receipt unconfirmed"
      )
    ).toBeVisible()
    expect(
      within(history).getByText(/Do not resend automatically/)
    ).toBeVisible()
  })

  it("offers a reviewed retry only for retryable failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json([deliveryRecord({ status: "failed", attempts: 1 })])
      )
    )
    show()
    expect(
      await screen.findByRole("button", { name: "Review delivery retry" })
    ).toBeVisible()
  })

  it("describes a missing saved copy in plain words", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json([]))
    )
    const user = userEvent.setup()
    show({
      ...sale(),
      render_document: undefined as unknown as RenderDocument,
      render_document_sha256: undefined as unknown as string,
    })
    await user.click(screen.getByRole("button", { name: "Email invoice" }))
    const dialog = await screen.findByRole("dialog")
    expect(
      within(dialog).getByText(/The saved copy is unavailable/)
    ).toBeVisible()
    expect(
      within(dialog).queryByText(/server snapshot/)
    ).not.toBeInTheDocument()
  })
})

describe("DeliveryHistory plain words", () => {
  it("describes the retry recheck without technical wording", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json([deliveryRecord({ status: "failed", attempts: 1 })])
      )
    )
    const user = userEvent.setup()
    show()
    await user.click(
      await screen.findByRole("button", { name: "Review delivery retry" })
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Retry this delivery",
    })
    expect(
      within(dialog).getByText(/Current authority, state, limits/)
    ).toBeVisible()
    expect(
      within(dialog).queryByText(/server rechecks/)
    ).not.toBeInTheDocument()
  })
})

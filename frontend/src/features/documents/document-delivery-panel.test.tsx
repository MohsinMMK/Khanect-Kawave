import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { RenderDocument } from "@/lib/render-document"
import type { AuthUser, DocumentView } from "@/lib/types"
import { DocumentDeliveryPanel } from "./document-delivery-panel"

const authMock = vi.hoisted(() => ({ user: null as AuthUser | null }))
vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
  useAuth: () => ({ user: authMock.user }),
}))

afterEach(() => {
  vi.unstubAllGlobals()
})

const bill = {
  id: "bill-1",
  doc_type: "purchase_bill",
  status: "posted",
  doc_number: "PB-1",
  party_id: "sup-1",
  lines: [],
  journal_lines: [],
  settlements: [],
  render_document: {
    snapshot_version: 1,
    customer: { name: "Gulf Supply", email: "ap@gulf.qa" },
  } as unknown as RenderDocument,
  render_document_sha256: "a".repeat(64),
} as unknown as DocumentView

function showPanel(user: AuthUser) {
  authMock.user = user
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response("[]", {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
    )
  )
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <DocumentDeliveryPanel
        document={bill}
        canExport
        canSend
        onReload={async () => {}}
      />
    </QueryClientProvider>
  )
}

const owner: AuthUser = { id: "u1", username: "owner", role: "owner" }

describe("DocumentDeliveryPanel", () => {
  it("offers Review email while delivery is on and keeps only Download PDF while it is off", () => {
    showPanel({ ...owner, document_delivery_enabled: true })
    expect(
      screen.getByRole("button", { name: "Review email" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Download PDF" })
    ).toBeInTheDocument()
    cleanup()

    showPanel({ ...owner, document_delivery_enabled: false })
    expect(screen.queryByRole("button", { name: "Review email" })).toBeNull()
    expect(
      screen.getByRole("button", { name: "Download PDF" })
    ).toBeInTheDocument()
  })
})

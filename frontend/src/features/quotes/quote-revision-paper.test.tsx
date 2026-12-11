import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"

import type { QuoteRevision } from "@/lib/quote-approval"
import { QuoteRevisionPaper } from "./quote-revision-paper"

function revision(
  presentation?: QuoteRevision["snapshot"]["issuer_presentation"]
): QuoteRevision {
  return {
    quote_id: "quote-1",
    revision_id: "revision-1",
    revision_number: 1,
    version: 3,
    snapshot_hash: "c".repeat(64),
    expires_at: "2026-10-18T20:59:00Z",
    issued_at: "2026-10-08T09:00:00Z",
    state: "pending",
    non_reserving: true,
    render_document_sha256: "d".repeat(64),
    render_document: {} as QuoteRevision["render_document"],
    snapshot: {
      business: {
        display_name: "Pearl Mobiles",
        legal_name: null,
        address: null,
        phone: null,
        email: null,
      },
      customer: null,
      quote_number: "QUO-000001",
      currency: "QAR",
      tax_label: "Tax not applied",
      terms: null,
      payment_terms_days: null,
      customer_reference: null,
      lines: [],
      gross: "0.00",
      discount: "0.00",
      net: "0.00",
      ...(presentation === undefined
        ? {}
        : { issuer_presentation: presentation }),
    },
  }
}

describe("QuoteRevisionPaper", () => {
  it("draws the logo and texts frozen with the revision", () => {
    const { container } = render(
      <QuoteRevisionPaper
        quote={revision({
          logo: {
            asset_id: "asset-9",
            sha256: "e".repeat(64),
            mime: "image/webp",
          },
          payment_details: "QNB 1234",
          footer_text: "Thank you!",
        })}
      />
    )
    expect(container.querySelector("img")).toHaveAttribute(
      "src",
      "/api/business-logos/asset-9"
    )
    expect(
      screen.getByRole("region", { name: "Payment details" })
    ).toHaveTextContent("QNB 1234")
    expect(screen.queryByRole("region", { name: "Return policy" })).toBeNull()
    expect(screen.getByText("Thank you!")).toBeInTheDocument()
  })

  it("renders unchanged for a revision frozen before branding existed", () => {
    const before = render(<QuoteRevisionPaper quote={revision()} />)
    const html = before.container.innerHTML
    before.unmount()
    const nulled = render(<QuoteRevisionPaper quote={revision(null)} />)
    expect(nulled.container.innerHTML).toBe(html)
    expect(nulled.container.querySelector("img")).toBeNull()
  })
})

describe("QuoteRevisionPaper with its own look (template v2)", () => {
  it("draws the new quote paper with the signature block", () => {
    const quote: QuoteRevision = {
      ...revision(),
      title: "Event tablets rental",
      signer_name: "Sara Ahmed",
      appearance: {
        layout: "classic",
        accent: "#171717",
        spacing: "roomy",
        show_logo: true,
        show_line_details: true,
        show_discount: true,
        show_terms: true,
      },
    }
    const { container } = render(<QuoteRevisionPaper quote={quote} />)
    expect(container.querySelector("[data-template='2']")).not.toBeNull()
    expect(screen.getByText("Event tablets rental")).toBeInTheDocument()
    expect(screen.getByText("Prepared for")).toBeInTheDocument()
    expect(screen.getByText("Accepted by")).toBeInTheDocument()
    expect(screen.getByText("For Pearl Mobiles")).toBeInTheDocument()
    expect(screen.getByText("Sara Ahmed")).toBeInTheDocument()
    expect(screen.getByText(/valid until/)).toBeInTheDocument()
  })

  it("keeps the original paper without a look", () => {
    const { container } = render(<QuoteRevisionPaper quote={revision()} />)
    expect(container.querySelector("[data-template='2']")).toBeNull()
  })
})

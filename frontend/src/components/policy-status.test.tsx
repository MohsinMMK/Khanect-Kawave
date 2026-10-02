import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"

import { PolicyStatus } from "./policy-status"

describe("PolicyStatus", () => {
  it("keeps concise status visible and factual detail in native disclosure", () => {
    render(
      <PolicyStatus status="Tax not configured">
        No tax applied; posted document governs ledger.
      </PolicyStatus>
    )

    expect(
      screen.getByRole("region", { name: "Policy status" })
    ).toHaveTextContent("Tax not configured")
    const details = document.querySelector("details")
    expect(details).not.toBeNull()
    expect(details).not.toHaveAttribute("open")
    expect(
      screen.getByText("No tax applied; posted document governs ledger.")
    ).toBeInTheDocument()
  })
})

import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"

import { StatusBadge } from "./staff-status"

describe("StatusBadge", () => {
  it("announces the staff label without the raw enum and keeps unlabelled values", () => {
    const { container } = render(<StatusBadge value="active" />)
    expect(screen.getByText("Active")).toBeInTheDocument()
    expect(container).not.toHaveTextContent("(active)")
    // A value without a separate label stays unchanged.
    render(<StatusBadge value="On hold" />)
    expect(screen.getByText("On hold")).toBeInTheDocument()
  })
})

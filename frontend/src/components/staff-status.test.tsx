import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"

import { StatusBadge } from "./staff-status"

describe("StatusBadge", () => {
  it("announces the staff label without the raw enum", () => {
    const { container } = render(<StatusBadge value="active" />)
    expect(screen.getByText("Active")).toBeInTheDocument()
    expect(container).not.toHaveTextContent("(active)")
  })

  it("keeps a value without a separate label unchanged", () => {
    render(<StatusBadge value="On hold" />)
    expect(screen.getByText("On hold")).toBeInTheDocument()
  })
})

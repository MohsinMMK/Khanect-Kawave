import { cleanup, render, screen } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"

import { PermissionAlert } from "./query-state"

describe("PermissionAlert", () => {
  it("states the permission in plain words and names a blocked action", () => {
    render(<PermissionAlert />)
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your role can't do this. Ask the owner or an accountant."
    )
    expect(screen.queryByText(/Server role/)).not.toBeInTheDocument()
    cleanup()

    render(<PermissionAlert action="write catalog" />)
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your role can't write catalog. Ask the owner or an accountant."
    )
  })

  it("names only the owner for an owner-only action", () => {
    render(<PermissionAlert ownerOnly action="make stock corrections" />)
    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent(
      "Only the owner can make stock corrections. Ask the owner."
    )
    expect(alert).not.toHaveTextContent(/accountant|Your role/)
  })
})

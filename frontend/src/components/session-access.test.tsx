import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { SessionAccessGate } from "./session-access"
describe("workspace access gate", () => {
  it("does not mount private children while authority is being checked", () => {
    render(
      <SessionAccessGate userPresent={false} isLoading isError={false}>
        <input aria-label="Private sale" />
      </SessionAccessGate>
    )
    expect(screen.queryByLabelText("Private sale")).not.toBeInTheDocument()
    expect(screen.getByText("Checking access")).toBeInTheDocument()
  })
})

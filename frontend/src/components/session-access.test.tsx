import { isPublicEntry } from "@/lib/public-routes"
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
  it("admits only the explicit pre-auth entry paths", () => {
    for (const path of [
      "/login",
      "/signup",
      "/setup",
      "/invite",
      "/reset",
      "/forgot-password",
      "/quotes/a/b",
    ])
      expect(isPublicEntry(path)).toBe(true)
    for (const path of [
      "/",
      "/documents/a",
      "/onboarding",
      "/settings",
      "/suppliers",
      "/signup-other",
    ])
      expect(isPublicEntry(path)).toBe(false)
  })
})

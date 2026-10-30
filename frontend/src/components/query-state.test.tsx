import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { ThemeProvider } from "@/components/theme-provider"
import {
  APPEARANCE_STORAGE_KEY,
  DEFAULT_APPEARANCE_PREFERENCES,
} from "@/lib/appearance"
import { ApiRequestError } from "@/lib/http"

import { ErrorAlert, PermissionAlert, QueryGate } from "./query-state"

afterEach(() => {
  window.localStorage.clear()
})

describe("PermissionAlert", () => {
  it("states the permission in plain words, names a blocked action and names only the owner for an owner-only action", () => {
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
    cleanup()

    render(<PermissionAlert ownerOnly action="make stock corrections" />)
    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent(
      "Only the owner can make stock corrections. Ask the owner."
    )
    expect(alert).not.toHaveTextContent(/accountant|Your role/)
  })
})

describe("ErrorAlert", () => {
  it("shows the server's message and retries until the retry is under way", async () => {
    const onRetry = vi.fn()
    const user = userEvent.setup()
    const { rerender } = render(
      <ErrorAlert
        error={new ApiRequestError("This day is closed.", 409, "conflict")}
        onRetry={onRetry}
      />
    )
    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent("Request failed")
    expect(alert).toHaveTextContent("This day is closed.")
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(onRetry).toHaveBeenCalledTimes(1)

    rerender(
      <ErrorAlert
        error={new Error("Network down")}
        onRetry={onRetry}
        isRetrying
      />
    )
    expect(screen.getByRole("button", { name: "Working" })).toBeDisabled()
  })
})

describe("QueryGate", () => {
  it("shows loading, then the error with the page's own title and Retry, then the content", async () => {
    const onRetry = vi.fn()
    const user = userEvent.setup()
    const gate = (props: { isPending: boolean; error: unknown }) => (
      <QueryGate {...props} onRetry={onRetry} errorTitle="Could not load items">
        <p>Items</p>
      </QueryGate>
    )
    const { rerender } = render(gate({ isPending: true, error: null }))
    expect(screen.getByLabelText("Loading")).toHaveAttribute(
      "aria-busy",
      "true"
    )
    expect(screen.queryByText("Items")).toBeNull()

    rerender(gate({ isPending: false, error: new Error("Offline") }))
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load items")
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(onRetry).toHaveBeenCalledTimes(1)

    rerender(gate({ isPending: false, error: null }))
    expect(screen.getByText("Items")).toBeInTheDocument()
  })

  it("speaks the interface language when the page passes no words", () => {
    window.localStorage.setItem(
      APPEARANCE_STORAGE_KEY,
      JSON.stringify({ ...DEFAULT_APPEARANCE_PREFERENCES, language: "ar" })
    )
    const { rerender } = render(
      <ThemeProvider>
        <QueryGate isPending error={null}>
          <p>Items</p>
        </QueryGate>
      </ThemeProvider>
    )
    expect(screen.getByLabelText("جارٍ التحميل")).toBeInTheDocument()

    rerender(
      <ThemeProvider>
        <QueryGate
          isPending={false}
          error={new Error("Offline")}
          onRetry={() => undefined}
        >
          <p>Items</p>
        </QueryGate>
        <PermissionAlert />
      </ThemeProvider>
    )
    expect(screen.getByText("تعذّر تنفيذ الطلب")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "حاول مرة أخرى" })
    ).toBeInTheDocument()
    expect(screen.getByText("غير مسموح")).toBeInTheDocument()
  })
})

import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { ThemeProvider } from "@/components/theme-provider"
import {
  APPEARANCE_STORAGE_KEY,
  DEFAULT_APPEARANCE_PREFERENCES,
} from "@/lib/appearance"
import { ApiRequestError, serverRefusalReason } from "@/lib/http"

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

  it("shows a server refusal's reason first and keeps the screen's recovery under it", () => {
    const recovery = "Your entries are still here. Reload the order."
    const { rerender } = render(
      <ErrorAlert
        error={
          new ApiRequestError(
            "This phone is already in stock (IMEI 356789012345678).",
            400,
            "validation_failed"
          )
        }
        title="Not saved"
        recovery={recovery}
      />
    )
    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent(
      "This phone is already in stock (IMEI 356789012345678)."
    )
    expect(alert).toHaveTextContent(recovery)

    rerender(
      <ErrorAlert
        error={
          new ApiRequestError(
            "This shop is paused. Contact Kawave.",
            403,
            "shop_suspended"
          )
        }
        recovery="This shop is paused. Contact Kawave."
      />
    )
    expect(
      screen.getAllByText("This shop is paused. Contact Kawave.")
    ).toHaveLength(1)
  })

  it("keeps the screen's recovery for version conflicts, missing records and lost connections", () => {
    const recovery = "Reload the quote and check the latest details."
    const failures = [
      new ApiRequestError(
        "This changed since you opened it. Reload and try again.",
        409,
        "version_conflict"
      ),
      new ApiRequestError("Quote not found", 404, "not_found"),
      new ApiRequestError(
        "Service unavailable. Check connection and retry.",
        0,
        "service_unavailable"
      ),
      new ApiRequestError("Something went wrong. Try again.", 500, "internal"),
      // An answer without the error envelope carries only a fallback sentence.
      new ApiRequestError(
        "This information changed. Reload and try again.",
        409
      ),
    ]
    for (const error of failures) {
      render(<ErrorAlert error={error} recovery={recovery} />)
      const alert = screen.getByRole("alert")
      expect(alert).toHaveTextContent(recovery)
      expect(alert).not.toHaveTextContent(error.message)
      cleanup()
    }
  })
})

describe("serverRefusalReason", () => {
  it("returns the server's sentence only for business refusals", () => {
    expect(
      serverRefusalReason(
        new ApiRequestError(
          "This invoice was cancelled, so it cannot get a credit note.",
          409,
          "conflict"
        )
      )
    ).toBe("This invoice was cancelled, so it cannot get a credit note.")
    expect(
      serverRefusalReason(
        new ApiRequestError(
          "You do not have permission to do this.",
          403,
          "forbidden"
        )
      )
    ).toBe("You do not have permission to do this.")
    expect(
      serverRefusalReason(
        new ApiRequestError("Changed.", 409, "version_conflict")
      )
    ).toBeNull()
    expect(
      serverRefusalReason(new ApiRequestError("Missing", 404, "not_found"))
    ).toBeNull()
    expect(
      serverRefusalReason(new ApiRequestError("   ", 400, "validation_failed"))
    ).toBeNull()
    expect(serverRefusalReason(new Error("Offline"))).toBeNull()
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

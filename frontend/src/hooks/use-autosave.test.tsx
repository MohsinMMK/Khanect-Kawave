import { act, render, renderHook, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { AutosaveIndicator } from "@/components/autosave-indicator"
import { BusinessScopeChangedError } from "@/lib/business-scope"
import type { DraftSaveRequest } from "@/lib/draft-save"
import { ApiRequestError } from "@/lib/http"
import { sessionRuntime } from "@/lib/session-runtime"
import type { AuthUser } from "@/lib/types"
import { useAutosave, type UseAutosaveOptions } from "./use-autosave"

type Draft = { memo: string }

const shopA: AuthUser = {
  id: "u",
  username: "owner",
  role: "owner",
  current_business: { business_id: "a", display_name: "A" },
}
const shopB: AuthUser = {
  ...shopA,
  current_business: { business_id: "b", display_name: "B" },
}

afterEach(() => {
  vi.useRealTimers()
  sessionRuntime.adopt(null, true)
})

function setup(overrides: Partial<UseAutosaveOptions<Draft>> = {}) {
  const save = vi.fn(async (request: DraftSaveRequest<Draft>) => ({
    version: request.expectedVersion + 1,
  }))
  const initialProps: UseAutosaveOptions<Draft> = {
    value: { memo: "first" },
    savedValue: { memo: "first" },
    savedVersion: 1,
    save,
    delayMs: 300,
    ...overrides,
  }
  const hook = renderHook(
    (props: UseAutosaveOptions<Draft>) => useAutosave(props),
    { initialProps }
  )
  return { hook, save, initialProps }
}

describe("useAutosave", () => {
  it("debounces edits, saves with the expected version and reports Saved", async () => {
    vi.useFakeTimers()
    sessionRuntime.adopt(shopA, true)
    const { hook, save, initialProps } = setup()
    expect(hook.result.current.status).toBe("saved")
    hook.rerender({ ...initialProps, value: { memo: "second" } })
    expect(hook.result.current.status).toBe("unsaved")
    expect(save).not.toHaveBeenCalled()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(save).toHaveBeenCalledOnce()
    expect(save.mock.calls[0][0]).toMatchObject({
      value: { memo: "second" },
      expectedVersion: 1,
    })
    expect(hook.result.current.status).toBe("saved")
  })

  it("flushes the latest edit immediately and returns the new version", async () => {
    sessionRuntime.adopt(shopA, true)
    const { hook, save, initialProps } = setup({ delayMs: 10_000 })
    hook.rerender({ ...initialProps, value: { memo: "typed" } })
    let version = 0
    await act(async () => {
      version = await hook.result.current.flush()
    })
    expect(version).toBe(2)
    expect(save).toHaveBeenCalledOnce()
  })

  it("reports an incomplete draft without saving it", async () => {
    vi.useFakeTimers()
    sessionRuntime.adopt(shopA, true)
    const { hook, save, initialProps } = setup({ enabled: false })
    hook.rerender({ ...initialProps, enabled: false, value: { memo: "x" } })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(hook.result.current.status).toBe("incomplete")
    expect(hook.result.current.incomplete).toBe(true)
    expect(save).not.toHaveBeenCalled()
    hook.rerender({ ...initialProps, enabled: true, value: { memo: "x" } })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(save).toHaveBeenCalledOnce()
    expect(hook.result.current.status).toBe("saved")
  })

  it("keeps the same idempotency key when retrying a failed attempt", async () => {
    sessionRuntime.adopt(shopA, true)
    const save = vi
      .fn<(request: DraftSaveRequest<Draft>) => Promise<{ version: number }>>()
      .mockRejectedValueOnce(new TypeError("network"))
      .mockResolvedValueOnce({ version: 2 })
    const { hook, initialProps } = setup({ save })
    hook.rerender({ ...initialProps, save, value: { memo: "edit" } })
    await act(async () => {
      await hook.result.current.flush().catch(() => undefined)
    })
    expect(hook.result.current.status).toBe("failed")
    await act(async () => {
      await hook.result.current.flush()
    })
    expect(save.mock.calls[1][0].idempotencyKey).toBe(
      save.mock.calls[0][0].idempotencyKey
    )
    expect(hook.result.current.status).toBe("saved")
  })

  it("reports a version conflict and rebases on review", async () => {
    sessionRuntime.adopt(shopA, true)
    const save = vi
      .fn<(request: DraftSaveRequest<Draft>) => Promise<{ version: number }>>()
      .mockRejectedValueOnce(new ApiRequestError("Changed", 409, "conflict"))
      .mockResolvedValueOnce({ version: 6 })
    const { hook, initialProps } = setup({ save })
    hook.rerender({ ...initialProps, save, value: { memo: "mine" } })
    await act(async () => {
      await hook.result.current.flush().catch(() => undefined)
    })
    expect(hook.result.current.status).toBe("conflict")
    act(() => hook.result.current.rebase({ memo: "theirs" }, 5))
    expect(hook.result.current.status).toBe("unsaved")
    await act(async () => {
      await hook.result.current.flush()
    })
    expect(save.mock.calls[1][0]).toMatchObject({
      value: { memo: "mine" },
      expectedVersion: 5,
    })
  })

  it("drops a pending debounced save when the editor unmounts", async () => {
    vi.useFakeTimers()
    sessionRuntime.adopt(shopA, true)
    const { hook, save, initialProps } = setup()
    hook.rerender({ ...initialProps, value: { memo: "left behind" } })
    hook.unmount()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(save).not.toHaveBeenCalled()
  })

  it("stops saving after a business switch", async () => {
    sessionRuntime.adopt(shopA, true)
    const { hook, save, initialProps } = setup({ delayMs: 10_000 })
    hook.rerender({ ...initialProps, value: { memo: "old shop" } })
    act(() => sessionRuntime.adopt(shopB))
    expect(hook.result.current.status).toBe("failed")
    expect(hook.result.current.error).toBeInstanceOf(BusinessScopeChangedError)
    await expect(hook.result.current.flush()).rejects.toBeInstanceOf(
      BusinessScopeChangedError
    )
    expect(save).not.toHaveBeenCalled()
  })
})

describe("AutosaveIndicator", () => {
  it("shows each status and announces saved, failed and conflict politely", () => {
    const { rerender } = render(<AutosaveIndicator status="saved" />)
    for (const [status, text] of [
      ["saved", "Saved"],
      ["saving", "Saving…"],
      ["unsaved", "Unsaved changes"],
      ["incomplete", "Draft incomplete"],
    ] as const) {
      rerender(<AutosaveIndicator status={status} />)
      expect(screen.getAllByText(text)[0]).toBeVisible()
    }

    rerender(<AutosaveIndicator status="saving" />)
    expect(screen.getByRole("status")).toHaveTextContent("")
    rerender(<AutosaveIndicator status="saved" />)
    expect(screen.getByRole("status")).toHaveTextContent("Saved")
    expect(screen.getByRole("status")).toHaveAttribute("aria-live", "polite")
  })

  it("offers Retry after a failure and Review after a conflict", async () => {
    const user = userEvent.setup()
    const onRetry = vi.fn()
    const onReview = vi.fn()
    const { rerender } = render(
      <AutosaveIndicator status="failed" onRetry={onRetry} />
    )
    expect(screen.getByRole("status")).toHaveTextContent("Not saved")
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(onRetry).toHaveBeenCalledOnce()
    rerender(<AutosaveIndicator status="conflict" onReview={onReview} />)
    expect(screen.getByRole("status")).toHaveTextContent("Changed elsewhere")
    await user.click(screen.getByRole("button", { name: "Review" }))
    expect(onReview).toHaveBeenCalledOnce()
  })
})

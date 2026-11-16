import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { ApiRequestError } from "./http"
import { sessionRuntime } from "./session-runtime"
import { useRetainedCommand } from "./use-retained-command"
function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { mutations: { retry: false } } })
      }
    >
      {children}
    </QueryClientProvider>
  )
}
afterEach(() => sessionRuntime.adopt(null, true))
describe("reviewed commands", () => {
  it("blocks repeated clicks synchronously and snapshots the original payload", async () => {
    let finish!: (value: string) => void
    const execute = vi.fn(
      (_body: { idempotency_key: string; selection: { paper: string } }) =>
        new Promise<string>((resolve) => {
          finish = resolve
        })
    )
    const hook = renderHook(() => useRetainedCommand(execute), { wrapper })
    const input = { idempotency_key: "original", selection: { paper: "a4" } }
    let first!: Promise<string | null>
    await act(async () => {
      first = hook.result.current.run(input)
      input.selection.paper = "thermal"
      expect(await hook.result.current.run(input)).toBeNull()
    })
    await waitFor(() => expect(execute).toHaveBeenCalledOnce())
    expect(execute.mock.calls[0]?.[0]).toEqual({
      idempotency_key: "original",
      selection: { paper: "a4" },
    })
    await act(async () => {
      finish("queued")
      expect(await first).toBe("queued")
    })
  })
  it("retains the exact request after a lost response and blocks replacement edits", async () => {
    const execute = vi
      .fn(async (_body: { idempotency_key: string; email: string }) => "queued")
      .mockRejectedValueOnce(new ApiRequestError("lost response", 0))
    const hook = renderHook(() => useRetainedCommand(execute), { wrapper })
    const original = {
      idempotency_key: "same-key",
      email: "reviewed@example.test",
    }
    await act(async () => {
      expect(await hook.result.current.run(original)).toBeNull()
    })
    original.email = "other@example.test"
    expect(hook.result.current.frozen).toBe(true)
    await act(async () => {
      expect(await hook.result.current.run(original)).toBeNull()
      expect(await hook.result.current.retry()).toBe("queued")
    })
    expect(execute).toHaveBeenCalledTimes(2)
    expect(execute.mock.calls[1]?.[0]).toEqual({
      idempotency_key: "same-key",
      email: "reviewed@example.test",
    })
    expect(hook.result.current.uncertain).toBe(false)
  })
  it("requires explicit review after a conflict, and releases uncertainty after a definitive rejection", async () => {
    const execute = vi
      .fn(async (_body: { expected_version: number }) => "issued")
      .mockRejectedValueOnce(
        new ApiRequestError("conflict", 409, "version_conflict")
      )
    const hook = renderHook(() => useRetainedCommand(execute), { wrapper })
    await act(async () => {
      await hook.result.current.run({ expected_version: 1 })
    })
    expect(hook.result.current.needsReview).toBe(true)
    await act(async () => {
      expect(await hook.result.current.run({ expected_version: 2 })).toBeNull()
    })
    act(() => hook.result.current.reviewed())
    await act(async () => {
      expect(await hook.result.current.run({ expected_version: 2 })).toBe(
        "issued"
      )
    })
    execute
      .mockRejectedValueOnce(new ApiRequestError("lost response", 503))
      .mockRejectedValueOnce(new ApiRequestError("invalid", 400))
    await act(async () => {
      await hook.result.current.run({ expected_version: 3 })
    })
    expect(hook.result.current.uncertain).toBe(true)
    await act(async () => {
      await hook.result.current.retry()
    })
    expect(hook.result.current.frozen).toBe(false)
  })
  it("treats other 409 refusals as final for that request, unless the caller holds them", async () => {
    const execute = vi
      .fn(async (_body: { idempotency_key: string }) => "saved")
      .mockRejectedValueOnce(
        new ApiRequestError("Period closed", 409, "period_closed")
      )
    const hook = renderHook(() => useRetainedCommand(execute), { wrapper })
    await act(async () => {
      expect(
        await hook.result.current.run({ idempotency_key: "first" })
      ).toBeNull()
    })
    expect(hook.result.current.needsReview).toBe(false)
    expect(hook.result.current.frozen).toBe(false)
    await act(async () => {
      expect(await hook.result.current.run({ idempotency_key: "second" })).toBe(
        "saved"
      )
    })

    const held = vi
      .fn(async (_body: { idempotency_key: string }) => "sent")
      .mockRejectedValueOnce(
        new ApiRequestError("Too soon", 409, "reminder_too_soon")
      )
    const holding = renderHook(
      () => useRetainedCommand(held, false, ["reminder_too_soon"]),
      { wrapper }
    )
    await act(async () => {
      await holding.result.current.run({ idempotency_key: "first" })
    })
    expect(holding.result.current.needsReview).toBe(true)
    await act(async () => {
      expect(
        await holding.result.current.run({ idempotency_key: "second" })
      ).toBeNull()
    })
    expect(held).toHaveBeenCalledOnce()
  })
  it("never dispatches a retained staff callback into another business", async () => {
    sessionRuntime.adopt(
      {
        id: "staff",
        username: "staff",
        role: "owner",
        current_business: { business_id: "a", display_name: "A" },
      },
      true
    )
    const execute = vi.fn(async (_body: { key: string }) => "issued")
    const hook = renderHook(() => useRetainedCommand(execute), { wrapper })
    const old = hook.result.current.run
    hook.unmount()
    sessionRuntime.adopt(
      {
        id: "staff",
        username: "staff",
        role: "owner",
        current_business: { business_id: "b", display_name: "B" },
      },
      true
    )
    expect(await old({ key: "old" })).toBeNull()
    expect(execute).not.toHaveBeenCalled()
  })
})

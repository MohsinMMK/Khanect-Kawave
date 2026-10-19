import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { DraftSaveCoordinator, type DraftSaveRequest } from "./draft-save"
import { ApiRequestError } from "./http"

type Draft = { memo: string }
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((yes) => {
    resolve = yes
  })
  return { promise, resolve }
}
afterEach(() => vi.useRealTimers())

describe("serialized draft saves", () => {
  it("flushes the last keystroke before debounce expires and returns the issue revision", async () => {
    vi.useFakeTimers()
    const save = vi.fn(async (_request: DraftSaveRequest<Draft>) => ({
      version: 2,
    }))
    const editor = new DraftSaveCoordinator({
      initialValue: { memo: "old" },
      initialVersion: 1,
      save,
    })
    editor.update({ memo: "last keystroke" })
    expect(save).not.toHaveBeenCalled()
    await expect(editor.flush()).resolves.toBe(2)
    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      value: { memo: "last keystroke" },
      expectedVersion: 1,
    })
    editor.dispose()
  })
  it("awaits the active save then saves newer edits without overlapping writes", async () => {
    const first = deferred<{ version: number }>()
    const requests: DraftSaveRequest<Draft>[] = []
    const save = vi.fn((request: DraftSaveRequest<Draft>) => {
      requests.push(request)
      return requests.length === 1
        ? first.promise
        : Promise.resolve({ version: 3 })
    })
    const editor = new DraftSaveCoordinator({
      initialValue: { memo: "old" },
      initialVersion: 1,
      save,
    })
    editor.update({ memo: "one" })
    const flush = editor.flush()
    await Promise.resolve()
    editor.update({ memo: "two" })
    expect(save).toHaveBeenCalledTimes(1)
    first.resolve({ version: 2 })
    await expect(flush).resolves.toBe(3)
    expect(
      requests.map((request) => [request.value.memo, request.expectedVersion])
    ).toEqual([
      ["one", 1],
      ["two", 2],
    ])
    expect(editor.getSnapshot().status).toBe("saved")
    editor.dispose()
  })
  it("retries ambiguous failure with the exact original request before newer edits", async () => {
    const attempts: DraftSaveRequest<Draft>[] = []
    const save = vi.fn(async (request: DraftSaveRequest<Draft>) => {
      attempts.push(request)
      if (attempts.length === 1)
        throw new ApiRequestError("Connection lost", 0, "service_unavailable")
      return { version: attempts.length }
    })
    const editor = new DraftSaveCoordinator({
      initialValue: { memo: "old" },
      initialVersion: 1,
      save,
    })
    editor.update({ memo: "possibly committed" })
    await expect(editor.flush()).rejects.toThrow("Connection lost")
    editor.update({ memo: "later edit" })
    await editor.flush()
    expect(attempts[1]).toBe(attempts[0])
    expect(attempts[2]?.idempotencyKey).not.toBe(attempts[0]?.idempotencyKey)
    expect(attempts[2]?.value.memo).toBe("later edit")
    editor.dispose()
  })
  it("releases a definitely rejected (validation or forbidden) attempt so corrected content saves", async () => {
    const rejections = [
      [
        "validation",
        new ApiRequestError("Bad price", 400, "validation_failed"),
      ],
      ["forbidden", new ApiRequestError("Not allowed", 403, "forbidden")],
    ] as const
    for (const [label, rejection] of rejections) {
      const attempts: DraftSaveRequest<Draft>[] = []
      const save = vi.fn(async (request: DraftSaveRequest<Draft>) => {
        attempts.push(request)
        if (attempts.length === 1) throw rejection
        return { version: 2 }
      })
      const editor = new DraftSaveCoordinator({
        initialValue: { memo: "old" },
        initialVersion: 1,
        save,
      })
      editor.update({ memo: "rejected" })
      await expect(editor.flush(), label).rejects.toBe(rejection)
      expect(editor.getSnapshot(), label).toEqual({
        status: "failed",
        error: rejection,
        retryRepeats: false,
      })
      vi.useFakeTimers()
      editor.update({ memo: "corrected" })
      expect(editor.getSnapshot().status, label).toBe("unsaved")
      await vi.advanceTimersByTimeAsync(600)
      expect(attempts, label).toHaveLength(2)
      expect(attempts[1], label).toMatchObject({
        value: { memo: "corrected" },
        expectedVersion: 1,
      })
      expect(attempts[1]?.idempotencyKey, label).not.toBe(
        attempts[0]?.idempotencyKey
      )
      expect(editor.getSnapshot().status, label).toBe("saved")
      editor.dispose()
      vi.useRealTimers()
    }
  })
  it("keeps an uncertain attempt for identical retry even after a later definite rejection", async () => {
    const attempts: DraftSaveRequest<Draft>[] = []
    const save = vi.fn(async (request: DraftSaveRequest<Draft>) => {
      attempts.push(request)
      if (attempts.length === 1) throw new ApiRequestError("Timeout", 504)
      if (attempts.length === 2)
        throw new ApiRequestError("Bad price", 400, "validation_failed")
      return { version: 2 }
    })
    const editor = new DraftSaveCoordinator({
      initialValue: { memo: "old" },
      initialVersion: 1,
      save,
    })
    editor.update({ memo: "maybe committed" })
    await expect(editor.flush()).rejects.toThrow("Timeout")
    expect(editor.getSnapshot().retryRepeats).toBe(true)
    await expect(editor.flush()).rejects.toThrow("Bad price")
    expect(editor.getSnapshot().retryRepeats).toBe(true)
    editor.update({ memo: "corrected" })
    await editor.flush()
    expect(attempts[1]).toBe(attempts[0])
    expect(attempts[2]).toBe(attempts[0])
    expect(attempts[3]?.value.memo).toBe("corrected")
    editor.dispose()
  })
  it("blocks issue on conflict and retains local edits for explicit rebase", async () => {
    const save = vi
      .fn(async (_request: DraftSaveRequest<Draft>) => ({ version: 6 }))
      .mockRejectedValueOnce(
        new ApiRequestError("Revision changed", 409, "conflict")
      )
    const editor = new DraftSaveCoordinator({
      initialValue: { memo: "original" },
      initialVersion: 1,
      save,
    })
    editor.update({ memo: "my retained edit" })
    await expect(editor.flush()).rejects.toThrow("Revision changed")
    await expect(editor.flush()).rejects.toThrow("Revision changed")
    expect(save).toHaveBeenCalledTimes(1)
    expect(editor.getSnapshot().status).toBe("conflict")
    editor.rebase({ memo: "their edit" }, 5)
    await expect(editor.flush()).resolves.toBe(6)
    expect(save.mock.calls[1]?.[0]).toMatchObject({
      value: { memo: "my retained edit" },
      expectedVersion: 5,
    })
    editor.dispose()
  })
  it("rejects delayed save after business context changes", async () => {
    const request = deferred<{ version: number }>()
    let current = true
    const editor = new DraftSaveCoordinator({
      initialValue: { memo: "old" },
      initialVersion: 1,
      save: () => request.promise,
      assertCurrent: () => {
        if (!current) throw new Error("Business changed")
      },
    })
    editor.update({ memo: "new" })
    const flush = editor.flush()
    await Promise.resolve()
    current = false
    request.resolve({ version: 2 })
    await expect(flush).rejects.toThrow("Business changed")
    expect(editor.getSnapshot().status).toBe("failed")
    editor.dispose()
  })
  it("ignores hydration and cancels debounce when editor closes", async () => {
    vi.useFakeTimers()
    const save = vi.fn(async () => ({ version: 2 }))
    const editor = new DraftSaveCoordinator({
      initialValue: { memo: "same" },
      initialVersion: 1,
      save,
    })
    editor.update({ memo: "same" })
    await vi.advanceTimersByTimeAsync(1000)
    expect(save).not.toHaveBeenCalled()
    editor.update({ memo: "changed" })
    editor.dispose()
    await vi.advanceTimersByTimeAsync(1000)
    expect(save).not.toHaveBeenCalled()
    await expect(editor.flush()).rejects.toThrow("closed")
  })
})

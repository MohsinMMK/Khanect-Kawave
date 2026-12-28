import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import {
  connectRequest,
  rememberConnect,
  resumeConnect,
  takeConnect,
} from "./connect-return"

afterEach(() => {
  sessionStorage.clear()
  vi.useRealTimers()
})

describe("connectRequest", () => {
  it("keeps the known names as the text the app sent", () => {
    expect(
      connectRequest({ client_id: "app", state: 123, scope: true, next: "/x" })
    ).toEqual({ client_id: "app", state: "123", scope: "true" })
  })
})

describe("coming back after signing in", () => {
  it("hands the request back once", () => {
    rememberConnect({ client_id: "app", state: "s" })
    expect(takeConnect()).toEqual({ client_id: "app", state: "s" })
    expect(takeConnect()).toBeNull()
  })

  it("forgets it after fifteen minutes and ignores anything unreadable", () => {
    vi.useFakeTimers()
    rememberConnect({ client_id: "app" })
    vi.advanceTimersByTime(15 * 60_000)
    expect(takeConnect()).toBeNull()
    sessionStorage.setItem("kawave.connect", "{")
    expect(takeConnect()).toBeNull()
  })

  it("waits for a real visit, not a preload", () => {
    rememberConnect({ client_id: "app" })
    expect(() => resumeConnect(true)).not.toThrow()
    expect(() => resumeConnect(false)).toThrow()
    expect(() => resumeConnect(false)).not.toThrow()
  })
})

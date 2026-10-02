import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { readCurrentSession } from "./session-api"
import { sessionRuntime } from "./session-runtime"
import { BusinessScopeChangedError } from "./business-scope"
afterEach(() => {
  sessionRuntime.adopt(null, true)
  vi.unstubAllGlobals()
})
describe("authoritative session adoption", () => {
  it("adopts the business returned by the server rather than the requested hint", async () => {
    const user = {
      id: "staff",
      username: "staff",
      role: "owner",
      current_business: { business_id: "server-business", display_name: null },
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(user), { status: 200 }))
    )
    await readCurrentSession()
    expect(
      sessionRuntime.getSnapshot().user?.current_business?.business_id
    ).toBe("server-business")
  })
  it("clears authority on an expired session", async () => {
    sessionRuntime.adopt(
      { id: "staff", username: "staff", role: "owner" },
      true
    )
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 401 }))
    )
    expect(await readCurrentSession()).toBeNull()
    expect(sessionRuntime.getSnapshot().phase).toBe("signed_out")
  })
  it("cannot reopen an editor from a delayed me response after a cross-tab change", async () => {
    let resolve!: (value: Response) => void
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((accept) => {
            resolve = accept
          })
      )
    )
    const result = readCurrentSession()
    const outcome = expect(result).rejects.toBeInstanceOf(
      BusinessScopeChangedError
    )
    sessionRuntime.beginCheck()
    resolve(
      new Response('{"id":"old","username":"old","role":"owner"}', {
        status: 200,
      })
    )
    await outcome
    expect(sessionRuntime.getSnapshot().user).toBeNull()
    expect(sessionRuntime.getSnapshot().phase).toBe("checking")
  })
})

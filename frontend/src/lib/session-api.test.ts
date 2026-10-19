import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { readCurrentSession } from "./session-api"
import { sessionRuntime } from "./session-runtime"
import { ApiRequestError } from "./http"
afterEach(() => {
  sessionRuntime.adopt(null, true)
  vi.unstubAllGlobals()
})
describe("authoritative session adoption", () => {
  it("adopts the business returned by the server rather than the hint and clears authority on an expired session", async () => {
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
  it("discards a retired 200 or 401 response and awaits fresh authority", async () => {
    for (const status of [200, 401]) {
      const responses: ((value: Response) => void)[] = []
      const fetch = vi.fn(
        () => new Promise<Response>((resolve) => responses.push(resolve))
      )
      vi.stubGlobal("fetch", fetch)
      const result = readCurrentSession()
      sessionRuntime.beginCheck()
      responses[0](
        new Response('{"id":"old","username":"old","role":"owner"}', { status })
      )
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
      expect(sessionRuntime.getSnapshot().user, `${status}`).toBeNull()
      expect(sessionRuntime.getSnapshot().phase, `${status}`).toBe("checking")
      responses[1](
        new Response('{"id":"current","username":"current","role":"cashier"}', {
          status: 200,
        })
      )
      expect(await result, `${status}`).toMatchObject({ id: "current" })
      expect(sessionRuntime.getSnapshot().user?.id, `${status}`).toBe("current")
      sessionRuntime.adopt(null, true)
    }
  })
  it("re-reads again if another epoch retires the replacement read", async () => {
    const responses: ((value: Response) => void)[] = []
    const fetch = vi.fn(
      () => new Promise<Response>((resolve) => responses.push(resolve))
    )
    vi.stubGlobal("fetch", fetch)
    const result = readCurrentSession()
    for (const index of [0, 1]) {
      sessionRuntime.beginCheck()
      responses[index](
        new Response('{"id":"old","username":"old","role":"owner"}', {
          status: 200,
        })
      )
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(index + 2))
      expect(sessionRuntime.getSnapshot().user).toBeNull()
      expect(sessionRuntime.getSnapshot().phase).toBe("checking")
    }
    responses[2](new Response("{}", { status: 401 }))
    expect(await result).toBeNull()
    expect(sessionRuntime.getSnapshot().phase).toBe("signed_out")
  })
  it("propagates a current-epoch 503 or network failure without retry or signed-out adoption", async () => {
    for (const status of [503, null]) {
      const label = `status ${status ?? "network"}`
      sessionRuntime.beginCheck()
      const fetch = vi.fn(async () => {
        if (status === null) throw new TypeError("Network unavailable")
        return new Response("{}", { status })
      })
      vi.stubGlobal("fetch", fetch)
      await expect(readCurrentSession(), label).rejects.toBeInstanceOf(
        ApiRequestError
      )
      expect(fetch, label).toHaveBeenCalledOnce()
      expect(sessionRuntime.getSnapshot().phase, label).toBe("checking")
      sessionRuntime.adopt(null, true)
    }
  })
})

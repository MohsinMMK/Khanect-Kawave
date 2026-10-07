import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { readCurrentSession } from "./session-api"
import { sessionRuntime } from "./session-runtime"
import { ApiRequestError } from "./http"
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
  it.each([200, 401])(
    "discards a retired %s response and awaits fresh authority",
    async (status) => {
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
      expect(sessionRuntime.getSnapshot().user).toBeNull()
      expect(sessionRuntime.getSnapshot().phase).toBe("checking")
      responses[1](
        new Response('{"id":"current","username":"current","role":"cashier"}', {
          status: 200,
        })
      )
      expect(await result).toMatchObject({ id: "current" })
      expect(sessionRuntime.getSnapshot().user?.id).toBe("current")
    }
  )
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
  it.each([503, null])(
    "propagates current-epoch %s failure without retry or signed-out adoption",
    async (status) => {
      sessionRuntime.beginCheck()
      const fetch = vi.fn(async () => {
        if (status === null) throw new TypeError("Network unavailable")
        return new Response("{}", { status })
      })
      vi.stubGlobal("fetch", fetch)
      await expect(readCurrentSession()).rejects.toBeInstanceOf(ApiRequestError)
      expect(fetch).toHaveBeenCalledOnce()
      expect(sessionRuntime.getSnapshot().phase).toBe("checking")
    }
  )
})

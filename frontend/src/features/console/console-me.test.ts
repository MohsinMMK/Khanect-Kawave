import { QueryClient } from "@tanstack/react-query"
import { isNotFound, isRedirect } from "@tanstack/react-router"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { requireConsole, skipConsoleSignIn } from "./console-me"

function answer(status: number, body: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        })
    )
  )
}

const refusal = { error: { code: "refused", message: "No." } }
const client = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } })
const thrown = (guard: Promise<void>) =>
  guard.then(
    () => null,
    (error: unknown) => error
  )
const goesTo = (error: unknown) =>
  isRedirect(error) ? error.options.to : undefined

afterEach(() => vi.unstubAllGlobals())

describe("Console route guards", () => {
  it("opens the Console only with a live session", async () => {
    answer(200, { operator: { operator_id: "op-1" } })
    expect(await thrown(requireConsole(client()))).toBeNull()
    answer(401, refusal)
    expect(goesTo(await thrown(requireConsole(client())))).toBe(
      "/console/sign-in"
    )
    // A server without the Console.
    answer(404, refusal)
    expect(isNotFound(await thrown(requireConsole(client())))).toBe(true)
    answer(500, refusal)
    expect(await thrown(requireConsole(client()))).toMatchObject({
      status: 500,
    })
  })

  it("skips the sign-in page with a live session", async () => {
    answer(200, { operator: { operator_id: "op-1" } })
    expect(goesTo(await thrown(skipConsoleSignIn(client())))).toBe("/console")
    answer(401, refusal)
    expect(await thrown(skipConsoleSignIn(client()))).toBeNull()
  })
})

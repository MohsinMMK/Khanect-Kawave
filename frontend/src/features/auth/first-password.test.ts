import { isRedirect } from "@tanstack/react-router"
import { describe, expect, it } from "vite-plus/test"

import { Route as AppRoute } from "@/routes/_app"
import { Route as CreatePasswordRoute } from "@/routes/create-password"
import { Route as IndexRoute } from "@/routes/index"
import { Route as OnboardingRoute } from "@/routes/onboarding"
import type { AuthUser } from "@/lib/types"

import { needsFirstPassword } from "./first-password"

function managedOwner(
  signIn: { password: boolean; google: boolean } | undefined,
  complete = false
): AuthUser {
  return {
    id: "u1",
    username: "owner",
    role: "owner",
    identity: {
      kind: "managed",
      email: "owner@gmail.com",
      email_verified: true,
      display_name: "Owner",
      ...(signIn ? { sign_in: signIn } : {}),
    },
    onboarding: { managed: true, complete },
  } as AuthUser
}

const googleOnly = managedOwner({ password: false, google: true })
const withPassword = managedOwner({ password: true, google: true })

async function redirectTo(
  load: ((args: never) => unknown) | undefined,
  session: AuthUser | null
) {
  expect(load).toBeTypeOf("function")
  try {
    await load?.({
      context: { queryClient: { fetchQuery: async () => session } },
      search: {},
    } as never)
    return null
  } catch (error) {
    expect(isRedirect(error)).toBe(true)
    if (!isRedirect(error)) return null
    return error.options.to ?? null
  }
}

describe("first password after a Google signup", () => {
  it("is needed only by a managed account without a password", () => {
    expect(needsFirstPassword(googleOnly)).toBe(true)
    expect(needsFirstPassword(withPassword)).toBe(false)
    // Older servers omit sign_in; those accounts always have a password.
    expect(needsFirstPassword(managedOwner(undefined))).toBe(false)
    expect(
      needsFirstPassword({
        ...googleOnly,
        identity: { ...googleOnly.identity!, kind: "legacy" },
      })
    ).toBe(false)
    expect(needsFirstPassword(null)).toBe(false)
  })

  it("keeps Home, the workspace and setup closed until the password exists", async () => {
    expect(await redirectTo(IndexRoute.options.beforeLoad, googleOnly)).toBe(
      "/create-password"
    )
    expect(await redirectTo(AppRoute.options.beforeLoad, googleOnly)).toBe(
      "/create-password"
    )
    expect(
      await redirectTo(OnboardingRoute.options.beforeLoad, googleOnly)
    ).toBe("/create-password")
    // A completed shop too, e.g. a staff member who joined with Google.
    expect(
      await redirectTo(
        AppRoute.options.beforeLoad,
        managedOwner({ password: false, google: true }, true)
      )
    ).toBe("/create-password")
  })

  it("lets the page open only for that account, without a loop", async () => {
    expect(
      await redirectTo(CreatePasswordRoute.options.beforeLoad, googleOnly)
    ).toBeNull()
    expect(
      await redirectTo(CreatePasswordRoute.options.beforeLoad, withPassword)
    ).toBe("/onboarding")
    expect(await redirectTo(CreatePasswordRoute.options.beforeLoad, null)).toBe(
      "/login"
    )
    expect(await redirectTo(IndexRoute.options.beforeLoad, withPassword)).toBe(
      "/onboarding"
    )
  })
})

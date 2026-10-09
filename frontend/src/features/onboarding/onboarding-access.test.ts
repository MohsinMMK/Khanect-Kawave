import { isRedirect } from "@tanstack/react-router"
import { afterEach, describe, expect, it } from "vite-plus/test"

import { Route as AppRoute } from "@/routes/_app"
import { onboardingSearch, Route as OnboardingRoute } from "@/routes/onboarding"
import { sessionRuntime } from "@/lib/session-runtime"
import type { AuthUser } from "@/lib/types"

import {
  clearOnboardingCompletionHandoff,
  markOnboardingCompletedInTab,
  onboardingGate,
  onboardingJustCompleted,
  resetOnboardingCompletionForTests,
  settleOnboardingCompletion,
  shellOnboardingRedirect,
  showsSetupWizard,
} from "./onboarding-access"

function user(
  role: AuthUser["role"],
  onboarding?: { managed: boolean; complete: boolean },
  identity?: { id?: string; businessId?: string }
): AuthUser {
  return {
    id: identity?.id ?? "u1",
    username: "person",
    role,
    ...(identity?.businessId
      ? {
          current_business: {
            business_id: identity.businessId,
            display_name: identity.businessId,
          },
        }
      : {}),
    onboarding,
  } as AuthUser
}

async function redirectTo(
  load: ((args: never) => unknown) | undefined,
  session: AuthUser | null,
  search?: { step?: number }
) {
  expect(load).toBeTypeOf("function")
  try {
    await load?.({
      context: {
        queryClient: { fetchQuery: async () => session },
      },
      search,
    } as never)
    return null
  } catch (error) {
    expect(isRedirect(error)).toBe(true)
    if (!isRedirect(error)) return null
    return error.options.to ?? null
  }
}

afterEach(() => {
  resetOnboardingCompletionForTests()
  sessionRuntime.adopt(null, true)
})

describe("onboarding access", () => {
  it("keeps step in the onboarding search and drops anything else", () => {
    expect(onboardingSearch({ step: "2" })).toEqual({ step: 2 })
    expect(onboardingSearch({ step: 5, extra: "no" })).toEqual({ step: 5 })
    expect(onboardingSearch({ step: 0 })).toEqual({})
    expect(onboardingSearch({ step: "6" })).toEqual({})
  })

  it.each([
    [
      "managed incomplete owner",
      user("owner", { managed: true, complete: false }),
      "/onboarding",
    ],
    ["completed owner", user("owner", { managed: true, complete: true }), null],
    ["legacy owner", user("owner", { managed: false, complete: false }), null],
    ["owner without onboarding", user("owner"), null],
    ["cashier", user("cashier", { managed: true, complete: false }), null],
    ["accountant", user("accountant"), null],
  ] as const)(
    "shell stays put or redirects for %s",
    (_label, session, expected) => {
      expect(shellOnboardingRedirect(session)).toBe(expected)
    }
  )

  it.each([
    [
      "managed incomplete owner",
      user("owner", { managed: true, complete: false }),
      null,
    ],
    ["completed owner", user("owner", { managed: true, complete: true }), "/"],
    ["legacy owner", user("owner", { managed: false, complete: false }), null],
    ["cashier", user("cashier", { managed: true, complete: false }), "/"],
    ["accountant", user("accountant", { managed: true, complete: false }), "/"],
  ] as const)("onboarding gate for %s", (_label, session, expected) => {
    expect(onboardingGate(session)).toBe(expected)
    expect(showsSetupWizard(session)).toBe(
      expected === null &&
        session.role === "owner" &&
        session.onboarding?.managed === true
    )
  })

  it("keeps Done available only after this tab completes setup", () => {
    const completed = user("owner", { managed: true, complete: true })
    expect(onboardingGate(completed, { step: 5 })).toBe("/")
    sessionRuntime.adopt(completed)
    markOnboardingCompletedInTab(completed)
    expect(onboardingGate(completed, { step: 4 })).toBeNull()
    expect(onboardingGate(completed, { step: 5 })).toBeNull()
    settleOnboardingCompletion()
    expect(onboardingGate(completed, { step: 4 })).toBe("/")
    expect(onboardingGate(completed, { step: 5 })).toBeNull()
    expect(onboardingGate(completed)).toBe("/")
  })

  it("drops Done when the business or user changes, and after Done is left", async () => {
    const completedA = user(
      "owner",
      { managed: true, complete: true },
      { id: "ua", businessId: "ba" }
    )
    const refreshingA = user(
      "owner",
      { managed: true, complete: false },
      { id: "ua", businessId: "ba" }
    )
    const completedB = user(
      "owner",
      { managed: true, complete: true },
      { id: "ua", businessId: "bb" }
    )
    const incompleteB = user(
      "owner",
      { managed: true, complete: false },
      { id: "ua", businessId: "bb" }
    )
    const otherUser = user(
      "owner",
      { managed: true, complete: true },
      { id: "ub", businessId: "ba" }
    )

    sessionRuntime.adopt(refreshingA)
    markOnboardingCompletedInTab(refreshingA)
    sessionRuntime.beginCheck()
    expect(onboardingJustCompleted(refreshingA)).toBe(true)
    sessionRuntime.adopt(completedA)
    settleOnboardingCompletion()
    expect(onboardingGate(completedA, { step: 5 })).toBeNull()
    expect(onboardingJustCompleted(incompleteB)).toBe(false)
    expect(onboardingJustCompleted(otherUser)).toBe(false)
    expect(onboardingGate(completedB, { step: 5 })).toBe("/")
    expect(onboardingGate(otherUser, { step: 5 })).toBe("/")

    sessionRuntime.adopt(completedB)
    expect(
      await redirectTo(OnboardingRoute.options.beforeLoad, completedB, {
        step: 5,
      })
    ).toBe("/")
    expect(onboardingJustCompleted(incompleteB)).toBe(false)
    expect(showsSetupWizard(incompleteB)).toBe(true)

    sessionRuntime.adopt(completedA)
    expect(onboardingGate(completedA, { step: 5 })).toBe("/")

    sessionRuntime.adopt(completedA)
    markOnboardingCompletedInTab(completedA)
    settleOnboardingCompletion()
    expect(onboardingGate(completedA, { step: 5 })).toBeNull()
    sessionRuntime.adopt({ ...completedA, capabilities: ["books"] })
    expect(onboardingGate(completedA, { step: 5 })).toBe("/")
    sessionRuntime.adopt(completedA)
    markOnboardingCompletedInTab(completedA)
    settleOnboardingCompletion()
    sessionRuntime.adopt(completedA, true)
    expect(onboardingJustCompleted(completedA)).toBe(false)
    expect(onboardingGate(completedA, { step: 5 })).toBe("/")

    sessionRuntime.adopt(completedA)
    markOnboardingCompletedInTab(completedA)
    settleOnboardingCompletion()
    expect(onboardingGate(completedA, { step: 5 })).toBeNull()
    clearOnboardingCompletionHandoff()
    expect(onboardingGate(completedA, { step: 5 })).toBe("/")
    expect(onboardingJustCompleted(completedA)).toBe(false)
  })

  it("sends a signed-out visit to login", () => {
    expect(onboardingGate(null)).toBe("/login")
    expect(showsSetupWizard(null)).toBe(false)
  })

  it("wires the shell and onboarding redirects without a loop", async () => {
    const incomplete = user("owner", { managed: true, complete: false })
    const completed = user("owner", { managed: true, complete: true })
    const legacy = user("owner", { managed: false, complete: false })
    const cashier = user("cashier")
    expect(await redirectTo(AppRoute.options.beforeLoad, incomplete)).toBe(
      "/onboarding"
    )
    expect(await redirectTo(AppRoute.options.beforeLoad, completed)).toBeNull()
    expect(await redirectTo(AppRoute.options.beforeLoad, legacy)).toBeNull()
    expect(await redirectTo(AppRoute.options.beforeLoad, cashier)).toBeNull()
    expect(await redirectTo(AppRoute.options.beforeLoad, null)).toBe("/login")
    expect(
      await redirectTo(OnboardingRoute.options.beforeLoad, incomplete)
    ).toBeNull()
    expect(
      await redirectTo(OnboardingRoute.options.beforeLoad, completed)
    ).toBe("/")
    expect(await redirectTo(OnboardingRoute.options.beforeLoad, legacy)).toBe(
      null
    )
    expect(await redirectTo(OnboardingRoute.options.beforeLoad, cashier)).toBe(
      "/"
    )
    expect(await redirectTo(OnboardingRoute.options.beforeLoad, null)).toBe(
      "/login"
    )
  })
})

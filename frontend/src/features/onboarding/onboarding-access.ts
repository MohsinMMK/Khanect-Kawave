import type { AuthUser } from "@/lib/types"

/** Incomplete managed owners cannot stay in the staff shell. Legacy owners and staff can. */
export function shellOnboardingRedirect(user: AuthUser): "/onboarding" | null {
  if (
    user.role === "owner" &&
    user.onboarding?.managed === true &&
    user.onboarding.complete === false
  )
    return "/onboarding"
  return null
}

/**
 * This tab's wizard has saved the completion marker and still needs to show
 * Done. A full reload clears it, so a fresh visit by a completed owner redirects.
 */
let completedInThisTab = false
let completionSettled = false

export function markOnboardingCompletedInTab() {
  completedInThisTab = true
  completionSettled = false
}

export function settleOnboardingCompletion() {
  completionSettled = true
}

export function onboardingJustCompleted() {
  return completedInThisTab
}

export function resetOnboardingCompletionForTests() {
  completedInThisTab = false
  completionSettled = false
}

/**
 * `/onboarding` is outside the staff shell.
 * Completed managed owners and non-owners leave. Legacy owners stay.
 * Step 5 stays only after this tab has just completed setup, so Done can render.
 */
export function onboardingGate(
  user: AuthUser | null,
  search?: { step?: number }
): "/login" | "/" | null {
  if (!user) return "/login"
  if (user.role !== "owner") return "/"
  if (user.onboarding?.managed === true && user.onboarding.complete === true) {
    if (!completedInThisTab) return "/"
    if (!completionSettled || search?.step === 5) return null
    return "/"
  }
  return null
}

export function showsSetupWizard(user: AuthUser | null) {
  return (
    user?.role === "owner" &&
    user.onboarding?.managed === true &&
    user.onboarding.complete === false
  )
}

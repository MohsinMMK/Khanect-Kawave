import { sessionRuntime } from "@/lib/session-runtime"
import { ONBOARDING_STEPS } from "./onboarding-model"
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
 * This tab has saved the completion marker and still needs to show Done for
 * that business and user. A full reload clears it. A session or business
 * change clears it too, so another owner cannot reuse the handoff.
 */
type CompletionHandoff = {
  businessId: string
  userId: string
  /** Role, context and capabilities of the user who finished. */
  authority: string
  epoch: number
}

let handoff: CompletionHandoff | null = null
let completionSettled = false
/** True while beginCheck has nulled the same session and adopt has not returned. */
let refreshInFlight = false
let sawEmptySession = sessionRuntime.getSnapshot().user === null

function businessIdOf(user: AuthUser) {
  return user.current_business?.business_id ?? "legacy-public"
}

function authorityKey(user: AuthUser) {
  return JSON.stringify([
    businessIdOf(user),
    user.id,
    user.business_context?.context_key ?? null,
    user.role,
    [...(user.capabilities ?? [])].sort(),
  ])
}

export function onboardingSubjectKey(user: AuthUser | null) {
  if (!user) return ""
  return `${user.id}:${businessIdOf(user)}`
}

function sameAuthority(user: AuthUser) {
  return (
    handoff !== null &&
    handoff.businessId === businessIdOf(user) &&
    handoff.userId === user.id &&
    handoff.authority === authorityKey(user)
  )
}

function clearHandoff() {
  handoff = null
  completionSettled = false
  refreshInFlight = false
}

function handoffAllows(user: AuthUser) {
  if (!sameAuthority(user) || !handoff) return false
  const snap = sessionRuntime.getSnapshot()
  if (handoff.epoch === snap.epoch) return true
  return refreshInFlight && snap.phase === "checking"
}

sessionRuntime.subscribe(() => {
  const snap = sessionRuntime.getSnapshot()
  const cameFromEmpty = sawEmptySession
  sawEmptySession = snap.user === null
  if (!handoff) return
  if (!snap.user) {
    if (snap.phase === "checking") {
      refreshInFlight = true
      return
    }
    clearHandoff()
    return
  }
  if (!sameAuthority(snap.user)) {
    clearHandoff()
    return
  }
  if (snap.epoch !== handoff.epoch) {
    // The completion read adopts this same owner after a null session.
    // A later epoch bump while that owner stays signed in is a new session.
    if (refreshInFlight || cameFromEmpty) {
      handoff = { ...handoff, epoch: snap.epoch }
      refreshInFlight = false
      return
    }
    clearHandoff()
    return
  }
  refreshInFlight = false
})

export function markOnboardingCompletedInTab(user: AuthUser) {
  handoff = {
    businessId: businessIdOf(user),
    userId: user.id,
    authority: authorityKey(user),
    epoch: sessionRuntime.getSnapshot().epoch,
  }
  completionSettled = false
  refreshInFlight = false
}

export function settleOnboardingCompletion() {
  completionSettled = true
}

export function onboardingJustCompleted(user: AuthUser | null) {
  return user !== null && handoffAllows(user)
}

/** Drop the handoff once Done is left, so a later visit cannot reopen it. */
export function clearOnboardingCompletionHandoff() {
  clearHandoff()
}

export function resetOnboardingCompletionForTests() {
  clearHandoff()
}

/**
 * `/onboarding` is outside the staff shell.
 * Completed managed owners and non-owners leave. Legacy owners stay.
 * Step 5 stays only after this business and user just completed setup here.
 */
export function onboardingGate(
  user: AuthUser | null,
  search?: { step?: number }
): "/login" | "/" | null {
  if (!user) return "/login"
  if (user.role !== "owner") return "/"
  if (user.onboarding?.managed === true && user.onboarding.complete === true) {
    if (!handoffAllows(user)) return "/"
    if (!completionSettled || search?.step === ONBOARDING_STEPS) return null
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

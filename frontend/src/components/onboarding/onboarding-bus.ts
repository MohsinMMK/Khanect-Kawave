/**
 * Window-event bus that lets Settings › Help and Search & actions replay the
 * welcome or the screen tour, which the shell's onboarding host owns.
 */
const EVENT = "khanect:onboarding"

export type OnboardingRequest = "welcome" | "tour"

export function requestOnboarding(kind: OnboardingRequest): void {
  window.dispatchEvent(
    new CustomEvent<OnboardingRequest>(EVENT, { detail: kind })
  )
}

export function subscribeOnboarding(
  listener: (kind: OnboardingRequest) => void
): () => void {
  const handle = (event: Event) => {
    const kind = (event as CustomEvent<unknown>).detail
    if (kind === "welcome" || kind === "tour") listener(kind)
  }
  window.addEventListener(EVENT, handle)
  return () => window.removeEventListener(EVENT, handle)
}

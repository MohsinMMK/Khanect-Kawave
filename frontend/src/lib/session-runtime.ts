import type { AuthUser } from "./types"
import { BusinessScopeChangedError } from "./business-scope"
import { setShopLocation } from "./shop-location"

export type SessionSnapshot = Readonly<{
  user: AuthUser | null
  epoch: number
  phase: "uninitialized" | "checking" | "active" | "signed_out"
}>
function authority(user: AuthUser | null) {
  return user
    ? JSON.stringify([
        user.current_business?.business_id ?? "legacy-public",
        user.id,
        user.business_context?.context_key ?? null,
        user.role,
        [...(user.capabilities ?? [])].sort(),
      ])
    : null
}

function sameUser(next: AuthUser | null, current: AuthUser | null) {
  if (next === current) return true
  if (!next || !current) return false
  return JSON.stringify(next) === JSON.stringify(current)
}

/** Browser-only authority observed from the server; no caller schema or role can establish access. */
export class SessionRuntime {
  private snapshot: SessionSnapshot = {
    user: null,
    epoch: 0,
    phase: "uninitialized",
  }
  private listeners = new Set<() => void>()
  getSnapshot = () => this.snapshot
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  private publish(
    user: AuthUser | null,
    phase: SessionSnapshot["phase"],
    advance: boolean
  ) {
    const epoch = this.snapshot.epoch + (advance ? 1 : 0)
    // A re-read that returns the same session keeps the snapshot, so the
    // routine /me check on each navigation wakes no subscriber.
    if (
      epoch === this.snapshot.epoch &&
      phase === this.snapshot.phase &&
      sameUser(user, this.snapshot.user)
    )
      return
    // The shared money and date helpers read the shop's location, so it
    // changes before any subscriber re-renders. A session check keeps the
    // last shop's location until the answer arrives.
    if (user) setShopLocation(user.current_business?.location)
    else if (phase === "signed_out") setShopLocation(null)
    this.snapshot = { user, phase, epoch }
    this.listeners.forEach((listener) => listener())
  }
  startInitialCheck() {
    if (this.snapshot.phase === "uninitialized")
      this.publish(null, "checking", false)
  }
  beginCheck() {
    this.publish(null, "checking", true)
  }
  adopt(user: AuthUser | null, force = false) {
    this.publish(
      user,
      user ? "active" : "signed_out",
      force || authority(user) !== authority(this.snapshot.user)
    )
  }
  capture(businessRequest = true, expectedEpoch = this.snapshot.epoch) {
    const { user } = this.snapshot
    const epoch = expectedEpoch
    const businessId = user
      ? (user.current_business?.business_id ?? "legacy-public")
      : null
    return {
      businessId,
      contextKey: user?.business_context?.context_key ?? null,
      assertCurrent: () => {
        if (
          epoch !== this.snapshot.epoch ||
          (businessRequest && this.snapshot.phase === "checking")
        )
          throw new BusinessScopeChangedError()
      },
    }
  }
}
export const sessionRuntime = new SessionRuntime()
/** Epoch-only selector: subscribers re-render when the session generation changes. */
export const sessionEpoch = () => sessionRuntime.getSnapshot().epoch

export function businessQueryKey<T extends readonly unknown[]>(key: T) {
  const { user, epoch } = sessionRuntime.getSnapshot()
  return [
    "business",
    user
      ? (user.current_business?.business_id ?? "legacy-public")
      : "unselected",
    user?.id ?? "unselected",
    "session",
    epoch,
    ...key,
  ] as const
}

export function isBusinessRequest(path: string) {
  return (
    path.startsWith("/api/") &&
    !path.startsWith("/api/auth/") &&
    !path.startsWith("/api/public/") &&
    path !== "/api/health" &&
    path !== "/api/ready"
  )
}

import type { AuthUser } from "@/lib/types"

/**
 * Where the session's current shop opens: a new managed owner's unfinished
 * setup first, replacing the sign-in page so browser Back from setup step 1
 * does not return to it, otherwise Home.
 */
export function shopHome(user: AuthUser): {
  to: "/" | "/onboarding"
  replace: boolean
} {
  const setup =
    user.role === "owner" &&
    user.onboarding?.managed === true &&
    !user.onboarding.complete
  return setup
    ? { to: "/onboarding", replace: true }
    : { to: "/", replace: false }
}

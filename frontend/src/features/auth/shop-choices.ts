import { jobOf } from "@/lib/jobs"
import type { AuthUser } from "@/lib/types"

/**
 * Where the session's current shop opens: a new managed owner's unfinished
 * setup first, replacing the sign-in page so browser Back from setup step 1
 * does not return to it, otherwise the page their job starts
 * on. Only arriving asks; Today stays a page like any other.
 */
export function shopHome(user: AuthUser): {
  to:
    | "/"
    | "/onboarding"
    | "/sell"
    | "/tables"
    | "/kitchen"
    | "/housekeeping"
    | "/front-desk"
  replace: boolean
} {
  const setup =
    user.role === "owner" &&
    user.onboarding?.managed === true &&
    !user.onboarding.complete
  if (setup) return { to: "/onboarding", replace: true }
  switch (jobOf(user)) {
    case "kitchen":
      return { to: "/kitchen", replace: false }
    case "housekeeping":
      return { to: "/housekeeping", replace: false }
    case "waiter":
      return { to: "/tables", replace: false }
    case "cashier":
      return {
        to: user.current_business?.rooms ? "/front-desk" : "/sell",
        replace: false,
      }
    default:
      return { to: "/", replace: false }
  }
}

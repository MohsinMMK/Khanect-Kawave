import { useState } from "react"
import { useNavigate } from "@tanstack/react-router"

import { useAuth } from "@/lib/auth"

/**
 * Ends the session and returns to sign-in. On an account-entry page a failed
 * logout still leaves (`leaveOnFailure`, the default); the shop shell passes
 * `false` so the failure reaches its menu, which says so and stays.
 */
export function useSignOut({ leaveOnFailure = true } = {}) {
  const { logout } = useAuth()
  const navigate = useNavigate()
  const [signingOut, setSigningOut] = useState(false)
  async function signOut() {
    setSigningOut(true)
    try {
      await logout()
    } catch (error) {
      if (!leaveOnFailure) {
        setSigningOut(false)
        throw error
      }
    }
    await navigate({ to: "/login" })
  }
  return { signOut, signingOut }
}

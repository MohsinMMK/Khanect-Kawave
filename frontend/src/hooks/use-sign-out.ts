import { useState } from "react"
import { useNavigate } from "@tanstack/react-router"

import { useAuth } from "@/lib/auth"

/** Ends the session and returns to sign-in; a failed logout still leaves. */
export function useSignOut() {
  const { logout } = useAuth()
  const navigate = useNavigate()
  const [signingOut, setSigningOut] = useState(false)
  async function signOut() {
    setSigningOut(true)
    await logout().catch(() => undefined)
    await navigate({ to: "/login" })
  }
  return { signOut, signingOut }
}

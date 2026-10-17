import type { AuthUser } from "@/lib/types"

/**
 * A managed account that signs in only with Google must create a password
 * before the app opens (`docs/specs/platform.md`, Google-only accounts).
 * Older servers omit `sign_in`; those accounts always have a password.
 */
export function needsFirstPassword(user: AuthUser | null): boolean {
  return (
    user?.identity?.kind === "managed" &&
    user.identity.sign_in?.password === false
  )
}

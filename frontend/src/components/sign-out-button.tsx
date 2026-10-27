import { Button } from "@/components/ui/button"
import { useSignOut } from "@/hooks/use-sign-out"

/**
 * Sign out for an account-entry page's header (`AccountPage`'s
 * `headerAction`): always a ghost button, on every page that keeps one.
 * `disabled` holds it while the page is busy with something else.
 */
export function SignOutButton({ disabled = false }: { disabled?: boolean }) {
  const { signOut, signingOut } = useSignOut()
  return (
    <Button
      type="button"
      variant="ghost"
      disabled={disabled || signingOut}
      onClick={() => void signOut()}
    >
      Sign out
    </Button>
  )
}

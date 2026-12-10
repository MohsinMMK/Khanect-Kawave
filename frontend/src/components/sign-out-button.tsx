import { Button } from "@/components/ui/button"
import { useSignOut } from "@/hooks/use-sign-out"
import { useT } from "@/lib/i18n/i18n"

/**
 * Sign out for an account-entry page's header (`AccountPage`'s
 * `headerAction`): always a ghost button, on every page that keeps one.
 * `disabled` holds it while the page is busy with something else.
 */
export function SignOutButton({ disabled = false }: { disabled?: boolean }) {
  const t = useT()
  const { signOut, signingOut } = useSignOut()
  return (
    <Button
      type="button"
      variant="ghost"
      disabled={disabled || signingOut}
      onClick={() => void signOut()}
    >
      {t("shell.signOut")}
    </Button>
  )
}

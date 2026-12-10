import { Link } from "@tanstack/react-router"

import { Button } from "@/components/ui/button"
import { useAuth } from "@/lib/auth"
import { useT } from "@/lib/i18n/i18n"

/**
 * The way from a shop that is not open yet to the person's other shops, in
 * an account page's header beside Sign out. Only managed sign-ins have more
 * than one shop.
 */
export function YourShopsButton() {
  const t = useT()
  const { user } = useAuth()
  if (user?.identity?.kind !== "managed") return null
  return (
    <Button
      role="link"
      nativeButton={false}
      variant="ghost"
      render={<Link to="/your-shops" />}
    >
      {t("shell.yourShops")}
    </Button>
  )
}

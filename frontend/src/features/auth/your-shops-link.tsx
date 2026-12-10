import { Link } from "@tanstack/react-router"

import { Button } from "@/components/ui/button"
import { useAuth } from "@/lib/auth"
import { useT } from "@/lib/i18n/i18n"

/**
 * The quiet link from a shop that is not open yet to the person's other
 * shops. Only managed sign-ins have more than one shop.
 */
export function YourShopsLink() {
  const t = useT()
  const { user } = useAuth()
  if (user?.identity?.kind !== "managed") return null
  return (
    <Button
      role="link"
      nativeButton={false}
      variant="link"
      size="text-link"
      render={<Link to="/your-shops" />}
    >
      {t("shell.yourShops")}
    </Button>
  )
}

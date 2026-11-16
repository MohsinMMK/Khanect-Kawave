import { Home01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Link,
  useRouter,
  type ErrorComponentProps,
} from "@tanstack/react-router"

import { ErrorAlert } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import { isNotFound } from "@/lib/http"
import { useT } from "@/lib/i18n/i18n"

/** The way back from a page that could not open. */
function HomeLink() {
  const t = useT()
  return (
    <div>
      <Button variant="outline" nativeButton={false} render={<Link to="/" />}>
        <HugeiconsIcon
          icon={Home01Icon}
          data-icon="inline-start"
          aria-hidden="true"
        />
        {t("home.routeError.goHome")}
      </Button>
    </div>
  )
}

/**
 * The router's page for an address that matches nothing, or a record the
 * shop does not have: a not-found notice with no retry and a Home link.
 */
export function RouteNotFound() {
  const t = useT()
  return (
    <div className="flex min-w-0 flex-col gap-4" data-slot="route-not-found">
      <ErrorAlert
        error={null}
        title={t("home.routeError.missingTitle")}
        recovery={t("home.routeError.missingText")}
      />
      <HomeLink />
    </div>
  )
}

/**
 * The router's page when a route fails to load, in place of its bare error
 * text. A missing record (404) reads as not found with no retry; any other
 * failure shows its reason with Try again, which loads the route again.
 */
export function RouteError({ error, reset }: ErrorComponentProps) {
  const t = useT()
  const router = useRouter()
  if (isNotFound(error)) return <RouteNotFound />
  return (
    <div className="flex min-w-0 flex-col gap-4" data-slot="route-error">
      <ErrorAlert
        error={error}
        title={t("home.routeError.title")}
        recovery={t("home.routeError.text")}
        onRetry={() => {
          reset()
          void router.invalidate()
        }}
      />
      <HomeLink />
    </div>
  )
}

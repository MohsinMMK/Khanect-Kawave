import { onlyPage, onlyPageAllows } from "@/lib/jobs"
import { Outlet, createFileRoute, redirect } from "@tanstack/react-router"

import { RoutePending } from "@/components/route-pending"
import { needsFirstPassword } from "@/features/auth/first-password"
import { waitingForAccess } from "@/features/auth/shop-access"
import { resumeConnect } from "@/features/integrations/connect-return"
import { shellOnboardingRedirect } from "@/features/onboarding/onboarding-access"
import { readCurrentSession } from "@/lib/session-api"
import { keys } from "@/lib/query-keys"
import { STALE } from "@/lib/query-policy"

export const Route = createFileRoute("/_app")({
  staleTime: STALE.session,
  pendingComponent: RoutePending,
  beforeLoad: async ({ context, location, preload }) => {
    const user = await (
      context.authQueryClient ?? context.queryClient
    ).fetchQuery({
      queryKey: keys.me,
      queryFn: readCurrentSession,
      // A hover preload may reuse a recent session read; the navigation that
      // commits always reads the session again.
      staleTime: preload ? STALE.route : 0,
    })
    if (!user) {
      throw redirect({ to: "/login" })
    }
    if (needsFirstPassword(user)) {
      throw redirect({ to: "/create-password" })
    }
    if (shellOnboardingRedirect(user)) {
      throw redirect({ to: "/onboarding" })
    }
    if (waitingForAccess(user)) {
      throw redirect({ to: "/access" })
    }
    resumeConnect(preload)
    const page = onlyPage(user.job)
    if (page && !onlyPageAllows(page, location.pathname)) {
      throw redirect({ to: page })
    }
    return { user }
  },
  component: AppLayout,
})

function AppLayout() {
  return <Outlet />
}

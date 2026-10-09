import { Outlet, createFileRoute, redirect } from "@tanstack/react-router"

import { RoutePending } from "@/components/route-pending"
import { shellOnboardingRedirect } from "@/features/onboarding/onboarding-access"
import { readCurrentSession } from "@/lib/session-api"
import { keys } from "@/lib/query-keys"
import { STALE } from "@/lib/query-policy"

export const Route = createFileRoute("/_app")({
  staleTime: STALE.session,
  pendingComponent: RoutePending,
  beforeLoad: async ({ context }) => {
    const user = await (
      context.authQueryClient ?? context.queryClient
    ).fetchQuery({
      queryKey: keys.me,
      queryFn: readCurrentSession,
      staleTime: 0,
    })
    if (!user) {
      throw redirect({ to: "/login" })
    }
    if (shellOnboardingRedirect(user)) {
      throw redirect({ to: "/onboarding" })
    }
    return { user }
  },
  component: AppLayout,
})

function AppLayout() {
  return <Outlet />
}

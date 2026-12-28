import { onlyPage } from "@/lib/jobs"
import { createFileRoute, redirect } from "@tanstack/react-router"

import { RoutePending } from "@/components/route-pending"
import { needsFirstPassword } from "@/features/auth/first-password"
import { waitingForAccess } from "@/features/auth/shop-access"
import { HomePage } from "@/features/home/home-page"
import { LandingPage } from "@/features/landing/landing-page"
import { resumeConnect } from "@/features/integrations/connect-return"
import { shellOnboardingRedirect } from "@/features/onboarding/onboarding-access"
import { useAuth } from "@/lib/auth"
import { loadMessages } from "@/lib/i18n/i18n"
import { prefetchHome } from "@/lib/prefetch"
import { readCurrentSession } from "@/lib/session-api"
import { keys } from "@/lib/query-keys"
import { STALE } from "@/lib/query-policy"

/**
 * `/` is the public landing page for signed-out visitors and Home for staff.
 * It sits outside `_app` so a signed-out visit renders the landing page
 * instead of redirecting to /login; the staff guard below mirrors `_app`.
 */
export const Route = createFileRoute("/")({
  staleTime: STALE.session,
  pendingComponent: RoutePending,
  beforeLoad: async ({ context, preload }) => {
    const user = await (
      context.authQueryClient ?? context.queryClient
    ).fetchQuery({
      queryKey: keys.me,
      queryFn: readCurrentSession,
      // A hover preload may reuse a recent session read; the navigation that
      // commits always reads the session again.
      staleTime: preload ? STALE.route : 0,
    })
    if (needsFirstPassword(user)) {
      throw redirect({ to: "/create-password" })
    }
    if (user && shellOnboardingRedirect(user)) {
      throw redirect({ to: "/onboarding" })
    }
    if (waitingForAccess(user)) {
      throw redirect({ to: "/access" })
    }
    if (user) resumeConnect(preload)
    const page = onlyPage(user?.job)
    if (page) {
      throw redirect({ to: page })
    }
    return { user }
  },
  // Home's text loads with the page, in the saved language only, and for a
  // signed-out visit too, so Home never paints without it. The landing page's
  // pictures bring their own.
  loader: async ({ context }) => {
    await Promise.all([
      context.user ? prefetchHome(context.queryClient) : undefined,
      loadMessages("home"),
      context.user ? undefined : loadMessages("art"),
    ])
  },
  component: StartPage,
})

function StartPage() {
  const { user, isLoading } = useAuth()
  if (user) return <HomePage />
  return isLoading ? <RoutePending /> : <LandingPage />
}

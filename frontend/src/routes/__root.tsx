import { useEffect, useLayoutEffect } from "react"
import {
  Outlet,
  createRootRouteWithContext,
  useRouterState,
} from "@tanstack/react-router"
import type { QueryClient } from "@tanstack/react-query"

import { AppShell } from "@/components/app-shell"
import { ToastHost } from "@/components/toast-host"
import { useAuth } from "@/lib/auth"
import { removePrerenderedPage } from "@/lib/prerendered-page"
import { pageTitle } from "@/lib/public-pages"
import type { AuthUser } from "@/lib/types"

export type RouterContext = {
  queryClient: QueryClient
  authUser: AuthUser | null
  authQueryClient?: QueryClient
}

export const Route = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
})

function RootLayout() {
  const { user } = useAuth()
  const pathname = useRouterState({
    select: (state) => state.resolvedLocation?.pathname,
  })
  const arrived = useRouterState({
    select: (state) =>
      state.status === "idle" && state.resolvedLocation !== undefined,
  })
  const signedIn = Boolean(user)
  // The first page is on screen, whatever it turned out to be.
  useLayoutEffect(() => {
    if (arrived) removePrerenderedPage()
  }, [arrived])
  useEffect(() => {
    if (pathname) document.title = pageTitle(pathname, signedIn)
  }, [pathname, signedIn])
  return (
    <ToastHost>
      <AppShell>
        <Outlet />
      </AppShell>
    </ToastHost>
  )
}

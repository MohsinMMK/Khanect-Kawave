import { Outlet, createRootRouteWithContext } from "@tanstack/react-router"
import type { QueryClient } from "@tanstack/react-query"

import { AppShell } from "@/components/app-shell"
import { ToastHost } from "@/components/toast-host"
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
  return (
    <ToastHost>
      <AppShell>
        <Outlet />
      </AppShell>
    </ToastHost>
  )
}

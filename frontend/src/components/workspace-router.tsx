import { useEffect, useSyncExternalStore } from "react"
import type { QueryClient } from "@tanstack/react-query"
import { RouterProvider, type AnyRouter } from "@tanstack/react-router"
import { useAuth } from "@/lib/auth"
import { sessionRuntime } from "@/lib/session-runtime"
export function WorkspaceRouter({
  client,
  authClient,
  router,
}: {
  client: QueryClient
  authClient: QueryClient
  router: AnyRouter
}) {
  const { user } = useAuth()
  const { epoch } = useSyncExternalStore(
    sessionRuntime.subscribe,
    sessionRuntime.getSnapshot,
    sessionRuntime.getSnapshot
  )
  useEffect(() => {
    void router.invalidate()
  }, [epoch, router])
  return (
    <RouterProvider
      router={router}
      context={{
        queryClient: client,
        authQueryClient: authClient,
        authUser: user,
      }}
    />
  )
}

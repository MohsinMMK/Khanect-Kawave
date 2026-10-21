import { QueryClientProvider, type QueryClient } from "@tanstack/react-query"
import {
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react"
import { createAppQueryClient } from "./query-client"
import { sessionEpoch, sessionRuntime } from "./session-runtime"

/** A session generation owns both its cache and every mounted editor. */
export function SessionWorkspaceBoundary({
  children,
}: {
  children: (client: QueryClient) => ReactNode
}) {
  const epoch = useSyncExternalStore(
    sessionRuntime.subscribe,
    sessionEpoch,
    sessionEpoch
  )
  return <WorkspaceGeneration key={epoch}>{children}</WorkspaceGeneration>
}
function WorkspaceGeneration({
  children,
}: {
  children: (client: QueryClient) => ReactNode
}) {
  const [client] = useState(createAppQueryClient)
  useEffect(
    () => () => {
      void client.cancelQueries()
      client.clear()
    },
    [client]
  )
  return (
    <QueryClientProvider client={client}>
      {children(client)}
    </QueryClientProvider>
  )
}

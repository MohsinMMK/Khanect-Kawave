import { WorkspaceRouter } from "@/components/workspace-router"
import { QueryClientProvider } from "@tanstack/react-query"
import { createRouter } from "@tanstack/react-router"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import { RouteError, RouteNotFound } from "@/components/route-error"
import { ThemeProvider } from "@/components/theme-provider"
import { AuthProvider } from "@/lib/auth"
import { SessionWorkspaceBoundary } from "@/lib/session-workspace"
import { AppDirectionProvider } from "@/lib/direction-context"
import { PRERENDERED_ID } from "@/lib/prerendered-page"
import { createAppQueryClient } from "@/lib/query-client"
import { STALE } from "@/lib/query-policy"
import { parseRouteSearch } from "@/lib/route-search-parse"
import { routeTree } from "@/routeTree.gen"

import "./index.css"

const queryClient = createAppQueryClient()

const router = createRouter({
  routeTree,
  defaultPreload: "intent",
  defaultPreloadStaleTime: STALE.route,
  defaultStaleTime: STALE.route,
  defaultPendingMs: 200,
  defaultPendingMinMs: 150,
  scrollRestoration: true,
  // A setup step scrolls inside its form (`StepFlow` `setup`), so a new step
  // starts that scroll at its top like a new page.
  scrollToTopSelectors: ['[data-slot="account-step-scroll"]'],
  // A long all-digit value (an 18-digit serial) keeps every digit.
  parseSearch: parseRouteSearch,
  // A page that fails to load, or an address or record that does not exist,
  // says so with a way Home instead of the router's bare error text.
  defaultErrorComponent: RouteError,
  defaultNotFoundComponent: RouteNotFound,
  context: {
    queryClient,
    authUser: null,
    authQueryClient: queryClient,
  },
})

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router
  }
}

const rootElement = document.getElementById("root")
if (!rootElement) {
  throw new Error("Root element #root not found")
}

// Unseen, but its copy of each id would still be found first.
if (document.documentElement.dataset.prerendered === "off") {
  document.getElementById(PRERENDERED_ID)?.remove()
}

createRoot(rootElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AppDirectionProvider>
          <AuthProvider>
            <SessionWorkspaceBoundary>
              {(client) => (
                <WorkspaceRouter
                  client={client}
                  authClient={queryClient}
                  router={router}
                />
              )}
            </SessionWorkspaceBoundary>
          </AuthProvider>
        </AppDirectionProvider>
      </ThemeProvider>
    </QueryClientProvider>
  </StrictMode>
)

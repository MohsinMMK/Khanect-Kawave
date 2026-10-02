import { createFileRoute } from "@tanstack/react-router"

import { HomePage } from "@/features/home/home-page"
import { prefetchPosWorkspace } from "@/lib/prefetch"

export const Route = createFileRoute("/_app/")({
  loader: ({ context }) => prefetchPosWorkspace(context.queryClient),
  component: HomePage,
})

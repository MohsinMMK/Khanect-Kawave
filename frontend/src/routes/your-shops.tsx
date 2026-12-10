import { createFileRoute } from "@tanstack/react-router"

import { YourShopsPage } from "@/features/auth/your-shops"
import { requireSignedIn } from "@/features/auth/your-shops-guard"

/** Every shop the person belongs to, reached from any of them. */
export const Route = createFileRoute("/your-shops")({
  beforeLoad: requireSignedIn,
  component: () => <YourShopsPage />,
})

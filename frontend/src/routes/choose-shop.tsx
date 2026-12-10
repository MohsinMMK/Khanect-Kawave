import { createFileRoute } from "@tanstack/react-router"

import { YourShopsPage } from "@/features/auth/your-shops"
import { requireSignedIn } from "@/features/auth/your-shops-guard"

/**
 * Sign-in sends a person who belongs to more than one shop here to pick the
 * one to open. Signed out, it is the sign-in page.
 */
export const Route = createFileRoute("/choose-shop")({
  beforeLoad: requireSignedIn,
  component: () => <YourShopsPage arriving />,
})

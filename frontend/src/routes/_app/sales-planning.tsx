import { createFileRoute, redirect } from "@tanstack/react-router"

/** Former Sales planning address; saved links continue to Quotes. */
export const Route = createFileRoute("/_app/sales-planning")({
  beforeLoad: () => {
    throw redirect({ to: "/quotes", replace: true })
  },
})

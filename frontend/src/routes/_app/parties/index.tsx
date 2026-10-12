import { createFileRoute, redirect } from "@tanstack/react-router"

// The combined list became Customers and Suppliers; old links land on Customers.
export const Route = createFileRoute("/_app/parties/")({
  beforeLoad: () => {
    throw redirect({ to: "/customers", replace: true })
  },
})

import { createFileRoute, redirect } from "@tanstack/react-router"

import { optionalSearchText } from "@/lib/route-search"

/** Former Sales & returns address; saved links continue to Invoices. */
export const Route = createFileRoute("/_app/sales")({
  validateSearch: (search: Record<string, unknown>) => ({
    original: optionalSearchText(search.original),
  }),
  beforeLoad: ({ search }) => {
    throw redirect({
      to: "/invoices",
      search: { returnFor: search.original },
      replace: true,
    })
  },
})

import { parseSearchWith } from "@tanstack/react-router"

import { parseSearchValue } from "@/lib/route-search"

/**
 * The router's `parseSearch`: long all-digit values keep every digit. It sits
 * apart from `route-search.ts` so screens that mock the router can still
 * import the search helpers.
 */
export const parseRouteSearch = parseSearchWith(parseSearchValue)

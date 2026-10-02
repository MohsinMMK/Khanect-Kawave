/** Query freshness. Mutations still invalidate; this only skips repeat GETs. */
export const STALE = {
  session: 5 * 60_000,
  reference: 60_000,
  route: 30_000,
} as const

export const QUERY_DEFAULTS = {
  staleTime: STALE.route,
  gcTime: 10 * 60_000,
  refetchOnWindowFocus: false as const,
  refetchOnReconnect: true as const,
  retry: false as const,
}

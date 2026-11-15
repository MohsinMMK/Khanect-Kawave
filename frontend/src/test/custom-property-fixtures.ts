/**
 * A shop with none of its own properties yet, as `/api/custom-properties`
 * answers it, for page tests whose fake API does not otherwise know it.
 */
export function emptyCustomPropertiesResponse(url: string): Response | null {
  if (!url.includes("/api/custom-properties?")) return null
  return new Response(
    JSON.stringify({
      properties: [],
      values: {},
      records: {},
      back_links: [],
      system_links: [],
      stamps: {},
      labels: {},
    }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  )
}

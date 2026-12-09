/** Where the sidebar reopens a customer or supplier: its register's peek. */
export function partyNavHref(
  kind: "customer" | "supplier",
  partyId: string
): string {
  return kind === "customer"
    ? `/customers?customer=${encodeURIComponent(partyId)}`
    : `/suppliers?supplier=${encodeURIComponent(partyId)}`
}

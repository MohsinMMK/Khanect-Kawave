import type { AuthUser } from "@/lib/types"

/**
 * Whether this server can email documents now. When it is off (renderer or
 * email transport disabled) email, reminder and quote send are hidden; share
 * links and downloads stay. Older servers omit the flag, which means on.
 */
export function documentDeliveryOn(
  user: Pick<AuthUser, "document_delivery_enabled"> | null | undefined
): boolean {
  return user?.document_delivery_enabled !== false
}

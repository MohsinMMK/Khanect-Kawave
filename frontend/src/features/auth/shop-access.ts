import { apiRequest } from "@/lib/http"
import type { AuthUser } from "@/lib/types"

/**
 * A shop started by signup waits for the product owner after its setup
 * (`docs/specs/platform.md`, Shop access). Older servers omit the flag;
 * those shops are open.
 */
export function waitingForAccess(user: AuthUser | null): boolean {
  return user?.current_business?.access_pending === true
}

/** The owner's access code opens the signed-in waiting shop. */
export const enterAccessCode = (code: string) =>
  apiRequest<{ access_pending: boolean }>("POST", "/api/business/access", {
    body: { code },
  })

/** After a decline, the owner asks Khanect to look again, once. */
export const askAccessAgain = () =>
  apiRequest<{ access_pending: boolean }>(
    "POST",
    "/api/business/access/ask-again"
  )

export type ShopAccessLink = { shop_name: string; owner_email: string }

/** The emailed approve link carries a token in its fragment only. */
export const inspectShopAccessLink = (token: string) =>
  apiRequest<ShopAccessLink>("POST", "/api/access/inspect", {
    anonymous: true,
    body: { token },
  })

export const approveShopAccessLink = (token: string) =>
  apiRequest<ShopAccessLink>("POST", "/api/access/approve", {
    anonymous: true,
    body: { token },
  })

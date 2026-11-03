import { useEffect, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowRight01Icon, Store01Icon } from "@hugeicons/core-free-icons"

import { AccountStep } from "@/components/account-page"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import { Spinner } from "@/components/ui/spinner"
import { SHOP_ROLE_LABEL, shopHome } from "@/features/auth/shop-choices"
import { useAuth } from "@/lib/auth"
import { serverRefusalReason } from "@/lib/http"
import {
  fetchMyBusinesses,
  profileQueryKeys,
  type MyBusiness,
} from "@/lib/profile-api"

const TITLE = "Choose a shop"
const DESCRIPTION = "You belong to more than one shop."

/**
 * After sign-in, a person with more than one shop picks the one to open
 * (`/choose-shop`). The session is already signed in to one of them;
 * choosing another switches to it first. Shops still waiting for approval
 * are listed too and open on the waiting page. The list is read here, not
 * handed over by the sign-in form, because every sign-in starts a new
 * session workspace that remounts the page. With one shop, or a list that
 * cannot be read, the session's own shop opens. A paused shop is listed but
 * cannot be opened; when the server still refuses a shop, its reason shows
 * below the list.
 */
export function ShopChooser({
  onOpeningChange,
}: {
  /** True while a shop is opening, for the page's header to hold still. */
  onOpeningChange?: (opening: boolean) => void
} = {}) {
  const auth = useAuth()
  const navigate = useNavigate()
  const [opening, setOpening] = useState<string | null>(null)
  const lock = useRef(false)
  useEffect(() => {
    onOpeningChange?.(opening !== null)
  }, [opening, onOpeningChange])
  const list = useQuery({
    queryKey: profileQueryKeys.businesses(),
    queryFn: ({ signal }) => fetchMyBusinesses(signal),
    enabled: auth.user?.identity?.kind === "managed",
    retry: false,
  })
  const shops = list.data?.businesses ?? []
  const nothingToChoose =
    auth.user?.identity?.kind !== "managed" ||
    list.isError ||
    (list.isSuccess && shops.length < 2)
  useEffect(() => {
    // Replace, so Back from the shop does not land here and bounce again.
    if (nothingToChoose && auth.user)
      void navigate({ ...shopHome(auth.user), replace: true })
  }, [nothingToChoose, auth.user, navigate])
  if (!list.isSuccess || nothingToChoose)
    return (
      <AccountStep title={TITLE} description={DESCRIPTION}>
        <LoadingBlock label="Opening your shop" />
      </AccountStep>
    )

  async function open(shop: MyBusiness) {
    if (lock.current || !auth.user) return
    lock.current = true
    setOpening(shop.business_id)
    try {
      const user =
        auth.user.current_business?.business_id === shop.business_id
          ? auth.user
          : await auth.switchBusiness(shop.business_id)
      await navigate(shopHome(user))
    } catch {
      /* AuthProvider keeps the switch error; it is shown below the list. */
    } finally {
      lock.current = false
      setOpening(null)
    }
  }

  return (
    <AccountStep title={TITLE} description={DESCRIPTION}>
      <ItemGroup>
        {shops.map((shop) => {
          const name = shop.display_name || "Unnamed shop"
          const paused = shop.suspended === true
          return (
            <div role="listitem" key={shop.business_id}>
              <Item
                render={
                  <button type="button" disabled={opening !== null || paused} />
                }
                variant="outline"
                size="sm"
                interactive="button"
                onClick={() => void open(shop)}
              >
                <ItemMedia variant="action-icon">
                  <HugeiconsIcon icon={Store01Icon} aria-hidden="true" />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>{name}</ItemTitle>
                  <ItemDescription>
                    {paused
                      ? "Paused. Contact Kawave."
                      : shop.access_pending
                        ? "Waiting for approval"
                        : SHOP_ROLE_LABEL[shop.role]}
                  </ItemDescription>
                </ItemContent>
                <ItemActions>
                  {opening === shop.business_id ? (
                    <Spinner aria-label={`Opening ${name}`} />
                  ) : (
                    <HugeiconsIcon
                      icon={ArrowRight01Icon}
                      className="size-4 text-muted-foreground rtl:rotate-180"
                      aria-hidden="true"
                    />
                  )}
                </ItemActions>
              </Item>
            </div>
          )
        })}
      </ItemGroup>
      {auth.switchError ? (
        <ErrorAlert
          error={auth.switchError}
          title="We couldn’t open that shop"
          recovery={
            // A refusal names its reason first; trying the same shop again
            // would only repeat it.
            serverRefusalReason(auth.switchError)
              ? "Access was checked again. Choose another shop."
              : "Access was checked again. Try again or choose another shop."
          }
        />
      ) : null}
    </AccountStep>
  )
}

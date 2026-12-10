import { useEffect, useRef, useState } from "react"
import { useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Add01Icon,
  ArrowRight01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons"

import { AccountPage, AccountStep } from "@/components/account-page"
import {
  businessLogoUrl,
  SHOP_STATE_LABELS,
  shopState,
  useBusinessChoices,
  type ShopState,
} from "@/components/business-choices"
import { CreateShopDialog } from "@/components/create-shop-dialog"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { ShopMark } from "@/components/shop-mark"
import { SignOutButton } from "@/components/sign-out-button"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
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
import { jobLabel, jobOf } from "@/lib/jobs"
import { shopHome } from "@/features/auth/shop-choices"
import { useAuth } from "@/lib/auth"
import { serverRefusalReason } from "@/lib/http"
import { useT, type MessageKey } from "@/lib/i18n/i18n"
import type { MyBusiness } from "@/lib/profile-api"

const STATE_BADGES: Record<
  ShopState,
  "success" | "info" | "warning" | "error" | "outline"
> = {
  open: "success",
  setup: "info",
  waiting: "warning",
  declined: "error",
  paused: "outline",
}

/** What the person does next there; an open shop just opens. */
function nextStep(shop: MyBusiness, state: ShopState): MessageKey | null {
  switch (state) {
    case "open":
      return null
    case "setup":
      return "shell.yourShops.finishSetup"
    case "waiting":
      return shop.role === "admin"
        ? "shell.yourShops.enterCode"
        : "shell.yourShops.notOpen"
    case "declined":
      return "shell.yourShops.seeWhy"
    case "paused":
      return "shell.yourShops.contact"
  }
}

/**
 * Every shop a person belongs to, with how far each has got and what to do
 * next there, and Add shop (`/your-shops`). `arriving` is the same page just
 * after sign-in (`/choose-shop`): the session is already signed in to one
 * shop, so with one shop, or a list that cannot be read, that shop opens.
 * The list is read here, not handed over by the sign-in form, because every
 * sign-in starts a new session workspace that remounts the page. A paused
 * shop is listed but cannot be opened; when the server still refuses a shop,
 * its reason shows below the list. The sidebar asks before a switch because
 * it closes drafts; here they are closed already, so a shop just opens.
 */
export function YourShopsPage({ arriving = false }: { arriving?: boolean }) {
  const t = useT()
  const auth = useAuth()
  const navigate = useNavigate()
  const [opening, setOpening] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const lock = useRef(false)
  const managed = auth.user?.identity?.kind === "managed"
  // Read again on each visit: a shop may have been approved meanwhile.
  const list = useBusinessChoices(managed, { staleTime: 0 })
  const shops = list.data?.businesses ?? []
  const leaving =
    !managed ||
    (arriving && (list.isError || (list.isSuccess && shops.length < 2)))
  useEffect(() => {
    // Replace, so Back from the shop does not land here and bounce again.
    if (leaving && auth.user)
      void navigate({ ...shopHome(auth.user), replace: true })
  }, [leaving, auth.user, navigate])

  async function open(shop: MyBusiness) {
    if (lock.current || !auth.user) return
    if (auth.user.current_business?.business_id === shop.business_id) {
      auth.dismissSwitchError()
      void navigate(shopHome(auth.user))
      return
    }
    lock.current = true
    setOpening(shop.business_id)
    try {
      await navigate(shopHome(await auth.switchBusiness(shop.business_id)))
    } catch {
      /* AuthProvider keeps the switch error; it is shown below the list. */
    } finally {
      lock.current = false
      setOpening(null)
    }
  }

  // Arriving with one shop goes straight there, so nothing is named yet.
  const waiting = leaving || list.isPending
  return (
    <AccountPage
      title={t("shell.yourShops")}
      headerAction={<SignOutButton disabled={opening !== null} />}
    >
      <AccountStep
        title={t("shell.yourShops")}
        action={
          waiting ? undefined : (
            <Button
              type="button"
              variant="outline"
              disabled={opening !== null}
              onClick={() => setCreating(true)}
            >
              <HugeiconsIcon icon={Add01Icon} data-icon="inline-start" />
              {t("shell.addShop")}
            </Button>
          )
        }
      >
        {waiting ? (
          <LoadingBlock
            label={t(
              leaving ? "shell.yourShops.opening" : "shell.switchShop.loading"
            )}
          />
        ) : list.isError ? (
          <ErrorAlert
            error={list.error}
            title={t("shell.switchShop.unavailable")}
            onRetry={() => void list.refetch()}
            retryLabel={t("shell.switchShop.retry")}
          />
        ) : shops.length === 0 ? (
          <p className="text-sm">{t("shell.switchShop.none")}</p>
        ) : (
          <ItemGroup>
            {shops.map((shop) => {
              const name = shop.display_name || t("shell.switchShop.unnamed")
              const state = shopState(shop)
              const role = t(jobLabel(jobOf(shop)))
              const next = nextStep(shop, state)
              // Just after sign-in no shop has been chosen yet.
              const current =
                !arriving &&
                shop.business_id === auth.user?.current_business?.business_id
              return (
                <div role="listitem" key={shop.business_id}>
                  <Item
                    render={
                      <button
                        type="button"
                        aria-current={current || undefined}
                        disabled={opening !== null || state === "paused"}
                      />
                    }
                    variant="outline"
                    size="sm"
                    interactive="button"
                    onClick={() => void open(shop)}
                  >
                    <ItemMedia>
                      <ShopMark
                        name={name}
                        logoSrc={businessLogoUrl(shop.business_id)}
                      />
                    </ItemMedia>
                    <ItemContent className="min-w-0">
                      <ItemTitle variant="multiline">
                        <bdi className="wrap-anywhere">{name}</bdi>
                      </ItemTitle>
                      <ItemDescription>
                        {next ? `${role} · ${t(next)}` : role}
                      </ItemDescription>
                    </ItemContent>
                    <ItemActions>
                      <Badge variant={STATE_BADGES[state]}>
                        {t(SHOP_STATE_LABELS[state])}
                      </Badge>
                      {opening === shop.business_id ? (
                        <Spinner
                          aria-label={t("shell.yourShops.openingNamed", {
                            shop: name,
                          })}
                        />
                      ) : current ? (
                        <HugeiconsIcon
                          icon={Tick02Icon}
                          className="size-4"
                          aria-hidden="true"
                        />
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
        )}
        {auth.switchError ? (
          <ErrorAlert
            error={auth.switchError}
            title={t("shell.yourShops.failed")}
            recovery={t(
              // A refusal names its reason first; trying the same shop again
              // would only repeat it.
              serverRefusalReason(auth.switchError)
                ? "shell.yourShops.failedRefused"
                : "shell.yourShops.failedRetry"
            )}
            onDismiss={auth.dismissSwitchError}
          />
        ) : null}
      </AccountStep>
      <CreateShopDialog open={creating} onClose={() => setCreating(false)} />
    </AccountPage>
  )
}

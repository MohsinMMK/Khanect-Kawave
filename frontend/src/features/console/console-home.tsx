import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"

import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import {
  SettingsGroup,
  SettingsList,
  SettingsListItem,
} from "@/components/settings-rows"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { WorkspaceTitle } from "@/components/workspace-heading"
import { useT } from "@/lib/i18n/i18n"

import {
  CONSOLE_PAGE_REFRESH_MS,
  consoleGone,
  consoleKeys,
  fetchConsoleShops,
  isWaitingForApproval,
  type ConsoleShop,
} from "./console-api"
import {
  activeUsersLabel,
  formatConsoleDate,
  formatRelativeTime,
  lastActiveLabel,
  ownerWithEmail,
  shopBadges,
  useConsoleWords,
  userCountLabel,
  type ConsoleWords,
} from "./console-format"
import { useNow } from "./use-now"

/**
 * The Console page: shops waiting for approval, then every shop. The list
 * is reread every 30 seconds and on window focus; the shell keeps the
 * waiting count for the account menu on its own poll.
 */
export function ConsoleHome() {
  const words = useConsoleWords()
  const { t } = words
  const now = useNow()
  const shops = useQuery({
    queryKey: consoleKeys.shops,
    queryFn: ({ signal }) => fetchConsoleShops(signal),
    refetchInterval: (query) =>
      consoleGone(query.state.error) ? false : CONSOLE_PAGE_REFRESH_MS,
    refetchOnWindowFocus: (query) => !consoleGone(query.state.error),
    staleTime: 0,
    retry: false,
  })
  const list = shops.data?.shops
  const waiting = list?.filter(isWaitingForApproval) ?? []

  return (
    <>
      <div className="flex flex-col gap-2">
        <WorkspaceTitle>{t("console.title")}</WorkspaceTitle>
        <p className="text-sm text-muted-foreground">
          {t("console.home.description")}
        </p>
      </div>
      {shops.isPending ? (
        <LoadingBlock label={t("console.home.loading")} />
      ) : shops.isError && consoleGone(shops.error) ? (
        <ConsoleUnavailable />
      ) : shops.isError && !list ? (
        <ErrorAlert
          error={shops.error}
          title={t("console.home.loadFailed")}
          onRetry={() => void shops.refetch()}
          isRetrying={shops.isFetching}
        />
      ) : list ? (
        <>
          {shops.isError ? (
            <ErrorAlert
              error={shops.error}
              title={t("console.home.refreshFailed")}
              onRetry={() => void shops.refetch()}
              isRetrying={shops.isFetching}
            />
          ) : null}
          <SettingsGroup
            title={t("console.home.waiting")}
            note={
              waiting.length > 0
                ? t(
                    waiting.length === 1
                      ? "console.home.waitingNoteOne"
                      : "console.home.waitingNoteMany",
                    { count: waiting.length }
                  )
                : undefined
            }
          >
            {waiting.length === 0 ? (
              <Empty variant="compact" kind="no-results">
                <EmptyHeader>
                  <EmptyTitle>{t("console.home.noneWaiting")}</EmptyTitle>
                </EmptyHeader>
              </Empty>
            ) : (
              <SettingsList>
                {waiting.map((shop) => (
                  <WaitingShopRow
                    key={shop.business_id}
                    shop={shop}
                    now={now}
                    words={words}
                  />
                ))}
              </SettingsList>
            )}
          </SettingsGroup>
          <SettingsGroup
            title={t("console.allShops")}
            note={
              list.length > 0
                ? t(
                    list.length === 1
                      ? "console.home.shopCountOne"
                      : "console.home.shopCountMany",
                    { count: list.length }
                  )
                : undefined
            }
          >
            {list.length === 0 ? (
              <Empty variant="compact" kind="nothing-yet">
                <EmptyHeader>
                  <EmptyTitle>{t("console.home.noShops")}</EmptyTitle>
                </EmptyHeader>
              </Empty>
            ) : (
              <SettingsList>
                {list.map((shop) => (
                  <ShopListRow
                    key={shop.business_id}
                    shop={shop}
                    now={now}
                    words={words}
                  />
                ))}
              </SettingsList>
            )}
          </SettingsGroup>
        </>
      ) : null}
    </>
  )
}

/** Shown once the server says this person no longer has the Console. */
export function ConsoleUnavailable() {
  const t = useT()
  return (
    <Empty variant="compact" kind="read-only">
      <EmptyHeader>
        <EmptyTitle>{t("console.home.unavailable")}</EmptyTitle>
        <EmptyDescription>{t("console.home.unavailableNote")}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button
          role="link"
          nativeButton={false}
          variant="outline"
          render={<Link to="/" />}
        >
          {t("console.backToApp")}
        </Button>
      </EmptyContent>
    </Empty>
  )
}

function ShopBadges({ shop }: { shop: ConsoleShop }) {
  const t = useT()
  return shopBadges(shop, t).map((badge) => (
    <Badge key={badge.label} variant={badge.variant}>
      {badge.label}
    </Badge>
  ))
}

function OpenShopButton({
  shop,
  label,
  accessibleName,
}: {
  shop: ConsoleShop
  label: string
  accessibleName: string
}) {
  return (
    <Button
      role="link"
      nativeButton={false}
      variant="outline"
      size="sm"
      aria-label={accessibleName}
      render={
        <Link
          to="/console/$businessId"
          params={{ businessId: shop.business_id }}
        />
      }
    >
      {label}
    </Button>
  )
}

function ShopTitle({ shop, badges }: { shop: ConsoleShop; badges: boolean }) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-2">
      <span className="min-w-0 break-words">{shop.shop_name}</span>
      {badges ? <ShopBadges shop={shop} /> : null}
    </span>
  )
}

function WaitingShopRow({
  shop,
  now,
  words,
}: {
  shop: ConsoleShop
  now: number
  words: ConsoleWords
}) {
  const { t } = words
  const finished = shop.requested_at ?? shop.created_at
  return (
    <SettingsListItem
      title={<ShopTitle shop={shop} badges={false} />}
      description={
        <>
          <span className="block break-words">{ownerWithEmail(shop)}</span>
          <span className="block">
            {t("console.home.finishedSetup", {
              when: formatRelativeTime(finished, now, words),
            })}{" "}
            · {userCountLabel(shop.members_total, t)}
          </span>
        </>
      }
      actions={
        <OpenShopButton
          shop={shop}
          label={t("console.home.review")}
          accessibleName={t("console.home.reviewShop", {
            name: shop.shop_name,
          })}
        />
      }
    />
  )
}

function ShopListRow({
  shop,
  now,
  words,
}: {
  shop: ConsoleShop
  now: number
  words: ConsoleWords
}) {
  const { t, language } = words
  return (
    <SettingsListItem
      title={<ShopTitle shop={shop} badges />}
      description={
        <>
          <span className="block break-words">{shop.owner_email}</span>
          <span className="block">
            {activeUsersLabel(shop, t)} ·{" "}
            {lastActiveLabel(shop.last_seen_at, now, words)} ·{" "}
            {t("console.home.created", {
              date: formatConsoleDate(shop.created_at, language),
            })}
          </span>
        </>
      }
      actions={
        <OpenShopButton
          shop={shop}
          label={t("console.home.view")}
          accessibleName={t("console.home.viewShop", { name: shop.shop_name })}
        />
      }
    />
  )
}

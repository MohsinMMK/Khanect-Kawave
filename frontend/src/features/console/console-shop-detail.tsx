import { ArrowLeft01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useState } from "react"

import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { useIsMobile } from "@/hooks/use-mobile"
import { useT } from "@/lib/i18n/i18n"

import {
  CONSOLE_PAGE_REFRESH_MS,
  consoleGone,
  consoleKeys,
  fetchConsoleShop,
  isWaitingForApproval,
} from "./console-api"
import {
  ConsoleUnavailable,
  ShopApproval,
  ShopProfileBody,
  ShopStatus,
} from "./console-shop-profile"

function BackToShops() {
  const t = useT()
  return (
    <Button
      role="link"
      nativeButton={false}
      variant="ghost"
      size="sm"
      className="shrink-0"
      render={<Link to="/console" />}
    >
      <HugeiconsIcon
        icon={ArrowLeft01Icon}
        className="rtl:rotate-180"
        data-icon="inline-start"
        aria-hidden="true"
      />
      {t("console.allShops")}
    </Button>
  )
}

/**
 * `/console/$businessId`: one shop as its own page, for links and
 * bookmarks. It shows the same profile as the sheet over the Console list
 * (Details beside Users from the tablet breakpoint), with Approve as the
 * header's action while the shop waits. The shop is reread every 30
 * seconds and on window focus; approving refreshes the list and the
 * shell's waiting count.
 */
export function ConsoleShopDetailPage({ businessId }: { businessId: string }) {
  const t = useT()
  const isMobile = useIsMobile()
  const [approving, setApproving] = useState(false)
  const detail = useQuery({
    queryKey: consoleKeys.shop(businessId),
    queryFn: ({ signal }) => fetchConsoleShop(businessId, signal),
    refetchInterval: (query) =>
      consoleGone(query.state.error) ? false : CONSOLE_PAGE_REFRESH_MS,
    refetchOnWindowFocus: (query) => !consoleGone(query.state.error),
    staleTime: 0,
    retry: false,
  })
  const data = detail.data
  const gone = consoleGone(detail.error)
  const shop = data && !gone ? data.shop : undefined
  const retry = () => void detail.refetch()

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <WorkspaceToolbar
        title={
          shop
            ? shop.shop_name
            : data && gone
              ? t("console.title")
              : t("console.detail.shop")
        }
        // The Console has its own frame, without the app's sidebar; the
        // phone header sits under the site header, which stays at the top.
        leading={<BackToShops />}
        className="max-md:top-16"
        meta={shop ? <ShopStatus shop={shop} /> : undefined}
        metaOnPhone
        primaryAction={
          shop && isWaitingForApproval(shop)
            ? {
                label: t("console.approveShop"),
                shortLabel: t("console.shop.approve"),
                onClick: () => setApproving(true),
              }
            : null
        }
      />
      {detail.isPending ? (
        <LoadingBlock label={t("console.detail.loading")} />
      ) : gone ? (
        // A shop is never deleted, so a 404 on a reread means the Console
        // itself is gone; on the first load it may also be a wrong shop id.
        data ? (
          <ConsoleUnavailable />
        ) : (
          <Empty variant="compact" kind="no-results">
            <EmptyHeader>
              <EmptyTitle>{t("console.detail.notFound")}</EmptyTitle>
            </EmptyHeader>
          </Empty>
        )
      ) : !data ? (
        <ErrorAlert
          error={detail.error}
          title={t("console.detail.loadFailed")}
          onRetry={retry}
          isRetrying={detail.isFetching}
        />
      ) : (
        <>
          {detail.isError ? (
            <ErrorAlert
              error={detail.error}
              title={t("console.detail.refreshFailed")}
              onRetry={retry}
              isRetrying={detail.isFetching}
            />
          ) : null}
          <ShopProfileBody
            shop={data.shop}
            setup={data.setup}
            members={data.members}
            fullPage={!isMobile}
          />
          <ShopApproval
            shop={data.shop}
            open={approving}
            onOpenChange={setApproving}
          />
        </>
      )}
    </div>
  )
}

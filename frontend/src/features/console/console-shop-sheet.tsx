import {
  Call02Icon,
  CheckmarkBadge01Icon,
  Mail01Icon,
} from "@hugeicons/core-free-icons"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useState, type ReactNode } from "react"

import { FormSheet } from "@/components/form-sheet"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import {
  ActionChipLabel,
  RecordActionChips,
  SheetLayoutMenu,
  SheetMoreMenu,
} from "@/components/record-sheet-parts"
import {
  ACTION_CHIP_CLASS,
  ACTION_PICKER_WORDS,
  useSheetLayout,
} from "@/components/record-sheet-model"
import { Button } from "@/components/ui/button"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty"

import {
  CONSOLE_PAGE_REFRESH_MS,
  consoleGone,
  consoleKeys,
  fetchConsoleShop,
  isWaitingForApproval,
  type ConsoleShop,
  type ConsoleShopDetail,
} from "./console-api"
import { useConsoleWords, type ConsoleWords } from "./console-format"
import {
  CONSOLE_ACTIONS_STORAGE_KEY,
  CONSOLE_LAYOUT_STORAGE_KEY,
} from "./console-register"
import {
  ConsoleUnavailable,
  ShopApproval,
  ShopProfileBody,
  ShopStatus,
  ShopTile,
} from "./console-shop-profile"

type ShopAction = "approve" | "email" | "call"
const DEFAULT_SHOP_ACTIONS: readonly ShopAction[] = ["approve", "email", "call"]

function shopActions({
  t,
}: ConsoleWords): RegisterViewDefinition<ShopAction>[] {
  return [
    {
      value: "approve",
      label: t("console.shop.approve"),
      description: t("console.shop.approveNote"),
      icon: CheckmarkBadge01Icon,
    },
    {
      value: "email",
      label: t("console.shop.email"),
      description: t("console.shop.emailNote"),
      icon: Mail01Icon,
    },
    {
      value: "call",
      label: t("console.shop.call"),
      description: t("console.shop.callNote"),
      icon: Call02Icon,
    },
  ]
}

/**
 * One shop over the Console list, as a record sheet: the shop's icon, name
 * and status in the header, one-tap actions (Approve while it waits, Email
 * the owner, Call the shop), the Drawer or Full page switch and More, then
 * Details and Users. The row's facts show at once; the shop's detail is
 * reread every 30 seconds while the sheet is open, as the shop page does.
 */
export function ConsoleShopSheet({
  businessId,
  row,
  onClose,
}: {
  businessId: string | undefined
  /** The list row when it is loaded: shows at once, before the fetch. */
  row: ConsoleShop | undefined
  onClose: () => void
}) {
  const { t } = useConsoleWords()
  const open = Boolean(businessId)
  // A closing sheet keeps what it showed until it has slid away.
  const [shownId, setShownId] = useState(businessId)
  if (businessId && businessId !== shownId) setShownId(businessId)
  const viewId = businessId ?? shownId
  const [approving, setApproving] = useState(false)
  const sheetLayout = useSheetLayout(CONSOLE_LAYOUT_STORAGE_KEY)
  const fullPage = sheetLayout.fullPage
  const detail = useQuery({
    queryKey: consoleKeys.shop(viewId ?? ""),
    queryFn: ({ signal }) => fetchConsoleShop(viewId ?? "", signal),
    enabled: open && Boolean(viewId),
    refetchInterval: (query) =>
      consoleGone(query.state.error) ? false : CONSOLE_PAGE_REFRESH_MS,
    refetchOnWindowFocus: (query) => !consoleGone(query.state.error),
    staleTime: 0,
    retry: false,
  })
  const data: ConsoleShopDetail | undefined = detail.data
  const shown: ConsoleShop | undefined =
    data?.shop ?? (row && row.business_id === viewId ? row : undefined)
  const gone = consoleGone(detail.error)

  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={shown?.shop_name ?? t("console.detail.shop")}
      headerLayout="record"
      titleLeading={shown ? <ShopTile size="header" /> : undefined}
      description={shown ? <ShopStatus shop={shown} /> : undefined}
      headerRow={
        shown && !gone ? (
          <ShopActionChips
            shop={shown}
            phone={data?.setup?.business_phone ?? null}
            onApprove={() => setApproving(true)}
          />
        ) : undefined
      }
      headerActions={
        shown ? (
          <>
            {sheetLayout.showMenu ? (
              <SheetLayoutMenu
                layout={sheetLayout.layout}
                onLayoutChange={sheetLayout.setLayout}
              />
            ) : null}
            <SheetMoreMenu label={t("console.shop.more")}>
              <DropdownMenuGroup>
                {isWaitingForApproval(shown) && !gone ? (
                  <DropdownMenuItem onClick={() => setApproving(true)}>
                    {t("console.approveShop")}
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem
                  render={
                    <Link
                      to="/console/$businessId"
                      params={{ businessId: shown.business_id }}
                    />
                  }
                >
                  {t("console.shop.openPage")}
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </SheetMoreMenu>
          </>
        ) : null
      }
      size={fullPage ? "full" : "profile"}
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footer={null}
    >
      {viewId ? (
        <SheetContent
          shown={shown}
          data={data}
          gone={gone}
          pending={detail.isPending}
          error={detail.isError ? detail.error : null}
          onRetry={() => void detail.refetch()}
          retrying={detail.isFetching}
          fullPage={fullPage}
        />
      ) : null}
      {shown ? (
        <ShopApproval
          shop={shown}
          open={approving}
          onOpenChange={setApproving}
        />
      ) : null}
    </FormSheet>
  )
}

function SheetContent({
  shown,
  data,
  gone,
  pending,
  error,
  onRetry,
  retrying,
  fullPage,
}: {
  shown: ConsoleShop | undefined
  data: ConsoleShopDetail | undefined
  gone: boolean
  pending: boolean
  error: Error | null
  onRetry: () => void
  retrying: boolean
  fullPage: boolean
}) {
  const { t } = useConsoleWords()
  // A shop is never deleted, so a 404 after the shop loaded means the
  // Console itself is gone; on the first load it may also be a wrong id.
  if (gone)
    return data ? (
      <ConsoleUnavailable />
    ) : (
      <Empty variant="compact" kind="no-results">
        <EmptyHeader>
          <EmptyTitle>{t("console.detail.notFound")}</EmptyTitle>
        </EmptyHeader>
      </Empty>
    )
  if (!shown)
    return pending ? (
      <LoadingBlock label={t("console.detail.loading")} />
    ) : (
      <ErrorAlert
        error={error}
        title={t("console.detail.loadFailed")}
        onRetry={onRetry}
        isRetrying={retrying}
      />
    )
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {/* A failed refresh keeps the last known details, and says so. */}
      {error ? (
        <ErrorAlert
          error={error}
          title={t(
            data ? "console.detail.refreshFailed" : "console.detail.loadFailed"
          )}
          onRetry={onRetry}
          isRetrying={retrying}
        />
      ) : null}
      <ShopProfileBody
        key={shown.business_id}
        shop={shown}
        setup={data?.setup}
        members={data?.members}
        fullPage={fullPage}
        failed={!data && Boolean(error)}
      />
    </div>
  )
}

/**
 * The header's one-tap actions: Approve while the shop waits for approval
 * (the same proof dialog as the shop page), Email the owner and Call the
 * shop's phone when setup gave one. + Action chooses which show.
 */
function ShopActionChips({
  shop,
  phone,
  onApprove,
}: {
  shop: ConsoleShop
  phone: string | null
  onApprove: () => void
}) {
  const words = useConsoleWords()
  const { t } = words

  function chip(action: ShopAction): ReactNode {
    switch (action) {
      case "approve":
        return isWaitingForApproval(shop) ? (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label={t("console.approveShop")}
            onClick={onApprove}
          >
            <ActionChipLabel
              icon={CheckmarkBadge01Icon}
              label={t("console.shop.approve")}
            />
          </Button>
        ) : null
      case "email":
        return shop.owner_email ? (
          <a
            href={`mailto:${shop.owner_email}`}
            aria-label={t("console.shop.emailOwner", {
              email: shop.owner_email,
            })}
            className={ACTION_CHIP_CLASS}
          >
            <ActionChipLabel
              icon={Mail01Icon}
              label={t("console.shop.email")}
            />
          </a>
        ) : null
      case "call":
        return phone ? (
          <a
            href={`tel:${phone.replace(/[^\d+]/g, "")}`}
            aria-label={t("console.shop.callShop", { phone })}
            className={ACTION_CHIP_CLASS}
          >
            <ActionChipLabel icon={Call02Icon} label={t("console.shop.call")} />
          </a>
        ) : null
    }
  }

  return (
    <RecordActionChips
      label={t("console.shop.actions")}
      actions={shopActions(words)}
      defaults={DEFAULT_SHOP_ACTIONS}
      storageKey={CONSOLE_ACTIONS_STORAGE_KEY}
      words={ACTION_PICKER_WORDS}
      chip={chip}
    />
  )
}

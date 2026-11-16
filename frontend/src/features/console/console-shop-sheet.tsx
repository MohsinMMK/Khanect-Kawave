import {
  Activity01Icon,
  Call02Icon,
  Cancel01Icon,
  CheckmarkBadge01Icon,
  CheckmarkCircle02Icon,
  Download01Icon,
  Flag02Icon,
  FullScreenIcon,
  Link01Icon,
  Logout01Icon,
  Mail01Icon,
  MailSend01Icon,
  MessageQuestionIcon,
  MoreHorizontalIcon,
  PauseIcon,
  PlayIcon,
  RefreshIcon,
  StoreRemove01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useEffect, useMemo, useState, type ReactNode } from "react"

import { DatabasePeek } from "@/components/database/database-page"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import { useDatabaseViews } from "@/components/database/use-database-views"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { RecordPage } from "@/components/record-page"
import {
  ActionChipLabel,
  RecordActionChips,
  type RecordActionDefinition,
  SheetLayoutMenu,
  SheetLayoutMenuItems,
} from "@/components/record-sheet-parts"
import {
  ACTION_CHIP_CLASS,
  ACTION_PICKER_WORDS,
  type SheetLayout,
  type SheetLayoutChoice,
  useRecordAddMode,
} from "@/components/record-sheet-model"
import { Button } from "@/components/ui/button"
import { DatabaseBarButton, DatabasePageBody } from "@/components/ui/database"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { copyRecordLink } from "@/features/sales-documents/record-link"
import { useIsMobile } from "@/hooks/use-mobile"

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
import { ConsolePeekPage } from "./console-peek"
import { CONSOLE_ACTIONS_STORAGE_KEY } from "./console-register"
import { useConsoleEnded } from "./console-session"
import { ShopActionFlow } from "./console-shop-actions"
import {
  SHOP_VIEWS_STORAGE_KEY,
  defaultShopViews,
  shopColumns,
} from "./console-shop-database"
import { useRetryCreation } from "./console-shop-hooks"
import {
  ConsoleSessionEnded,
  ShopDetails,
  ShopSections,
  ShopTile,
} from "./console-shop-profile"
import type { ShopActionKind } from "./console-action"
import { SHOP_ACTION_CHANGE, useConsoleMay } from "./console-role"
import { useNow } from "./use-now"

type ShopAction = "approve" | "email" | "call"
const DEFAULT_SHOP_ACTIONS: readonly ShopAction[] = ["approve", "email", "call"]

function shopActions({
  t,
}: ConsoleWords): RecordActionDefinition<ShopAction>[] {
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
 * One shop over the Console register, in the shared database's side peek
 * (DESIGN.md "Database views") or, with `presentation="page"` (the viewer
 * chose Full page, or `/console/$businessId` was opened), as a page in
 * place of the register. The page is the shop's name, its one-tap actions
 * (Approve while it waits, Email the owner, Call the shop), the register's
 * columns as properties, then the Details, Users, Plan and Notes tabs; the
 * full page shows the same page on the left and the tabs on the right. The
 * row's facts show at once; the shop's detail is reread every 30 seconds
 * while it is open. Every property only shows: a shop changes through the
 * ⋯ menu's actions, which ask why.
 */
export function ConsoleShopSheet({
  businessId,
  row,
  onClose,
  sheetLayout,
  presentation = "drawer",
  onBack,
  ids,
  onSwitch,
}: {
  businessId: string | undefined
  /** The list row when it is loaded: shows at once, before the fetch. */
  row: ConsoleShop | undefined
  onClose: () => void
  /** The viewer's Drawer or Full page choice, held by the caller. */
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  /** The full page's Back; closes the shop when left out. */
  onBack?: () => void
  /** The rows the register's view shows, for previous and next. */
  ids?: readonly string[]
  onSwitch?: (businessId: string) => void
}) {
  const { t } = useConsoleWords()
  // A closing peek keeps what it showed until it has slid away.
  const { open, viewId } = useRecordAddMode({ recordId: businessId })
  const page = presentation === "page"
  const exit = useDatabasePeekExit(Boolean(businessId) && !page)
  const [action, setAction] = useState<ShopActionKind | null>(null)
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
  const ended = useConsoleEnded()
  // A wrong id is a 404 too; rereading the operator tells the two apart.
  useEffect(() => {
    if (gone) ended()
  }, [ended, gone])
  const error = detail.isError ? detail.error : null
  const retry = () => void detail.refetch()
  // The detail failed to load: only the row's facts are known.
  const failed = !data && Boolean(error)

  // A shop is never deleted, so a 404 after the shop loaded means the
  // Console itself is gone; on the first load it may also be a wrong id.
  const state = gone ? (
    data ? (
      <ConsoleSessionEnded />
    ) : (
      <Empty variant="compact" kind="no-results">
        <EmptyHeader>
          <EmptyTitle>{t("console.detail.notFound")}</EmptyTitle>
        </EmptyHeader>
      </Empty>
    )
  ) : !shown ? (
    detail.isPending ? (
      <LoadingBlock label={t("console.detail.loading")} />
    ) : (
      <ErrorAlert
        error={error}
        title={t("console.detail.loadFailed")}
        onRetry={retry}
        isRetrying={detail.isFetching}
      />
    )
  ) : null
  // A failed refresh keeps the last known details, and says so.
  const refreshAlert = error ? (
    <ErrorAlert
      error={error}
      title={t(
        data ? "console.detail.refreshFailed" : "console.detail.loadFailed"
      )}
      onRetry={retry}
      isRetrying={detail.isFetching}
    />
  ) : null
  const retryCreation = useRetryCreation(shown)
  const details = shown ? (
    <ShopDetails shop={shown} setup={data?.setup} failed={failed} />
  ) : null
  const chips = (rows: boolean) =>
    shown && !gone ? (
      <ShopActionChips
        shop={shown}
        phone={data?.setup?.business_phone ?? null}
        onApprove={() => setAction("approve")}
        rows={rows}
      />
    ) : undefined
  const menu =
    shown && !(page && gone) ? (
      <ShopActionsMenu
        place={page ? "page" : "peek"}
        shop={shown}
        gone={gone}
        layout={page ? "page" : "drawer"}
        showLayout={sheetLayout.showMenu}
        onLayoutChange={sheetLayout.setLayout}
        onChoose={setAction}
        onRetry={retryCreation.retry}
        retrying={retryCreation.retrying}
      />
    ) : undefined
  const approval = shown ? (
    <ShopActionFlow
      shop={shown}
      kind={action}
      onClose={() => setAction(null)}
    />
  ) : null
  const sections = (layout: "sheet" | "page") =>
    shown && !state ? (
      <ShopSections
        key={shown.business_id}
        businessId={shown.business_id}
        shopName={shown.shop_name}
        layout={layout}
        details={details}
        people={data}
        limits={data?.limits}
      />
    ) : undefined

  if (page)
    return (
      <RecordPage
        label={t("console.detail.shop")}
        onBack={onBack ?? onClose}
        headerActions={menu}
        aside={!failed ? sections("page") : undefined}
      >
        <DatabasePageBody>
          {shown && !state ? (
            <>
              {/* The page title names the shop; the heading is for screen
                  readers. */}
              <h1 className="sr-only">
                <bdi>{shown.shop_name}</bdi>
              </h1>
              <div className="flex min-w-0 flex-col gap-6">
                {refreshAlert}
                <ShopPeekPage
                  key={shown.business_id}
                  shop={shown}
                  chips={chips(true)}
                  sections={details}
                />
              </div>
            </>
          ) : (
            state
          )}
        </DatabasePageBody>
        {approval}
      </RecordPage>
    )

  if (!exit.shown || !viewId) return null
  return (
    <>
      <DatabasePeek
        label={`${shown?.shop_name ?? t("console.detail.shop")}, ${t("console.detail.shop")}`}
        noun={t("console.detail.shop").toLocaleLowerCase()}
        ids={ids}
        currentId={viewId}
        onSwitch={onSwitch}
        onClose={onClose}
        closing={exit.closing}
        actions={menu}
      >
        {shown && !state ? (
          <div className="flex min-w-0 flex-col gap-6">
            {refreshAlert}
            <ShopPeekPage
              key={shown.business_id}
              shop={shown}
              chips={chips(false)}
              sections={failed ? details : sections("sheet")}
            />
          </div>
        ) : (
          state
        )}
      </DatabasePeek>
      {approval}
    </>
  )
}

/**
 * The shop's page, like a Notion database page: its icon and name, the
 * one-tap actions, the register's columns as properties (in the open view's
 * order and names: hiding or moving one here changes the register too), then
 * the sections. Every value only shows.
 */
function ShopPeekPage({
  shop,
  chips,
  sections,
}: {
  shop: ConsoleShop
  chips: ReactNode
  /** Left out on the full page, which shows them beside the page. */
  sections?: ReactNode
}) {
  const words = useConsoleWords()
  const { t } = words
  const now = useNow()
  const defaults = useMemo(() => defaultShopViews(t), [t])
  const views = useDatabaseViews(SHOP_VIEWS_STORAGE_KEY, defaults, "standing")
  const columns = useMemo(() => shopColumns(words, now), [words, now])
  return (
    <ConsolePeekPage<ConsoleShop>
      row={shop}
      title={shop.shop_name}
      titleLabel={t("console.detail.shop")}
      leading={<ShopTile size="hero" />}
      chips={chips}
      columns={columns}
      views={views}
      propertiesLabel={t("console.shop.details")}
      idPrefix={`console-shop-${shop.business_id}`}
      sections={sections}
    />
  )
}

/**
 * The ⋯ menu of a shop's page, the same in the side peek and on the full
 * page: how the shop opens (Drawer or Full page), the Console actions its
 * state allows, its activity log, its full page and its link. In the peek
 * it is the band's own button; on the full page it sits in the header
 * beside Drawer or Full page, which phones fold into this menu.
 */
function ShopActionsMenu({
  place,
  shop,
  gone,
  layout,
  showLayout,
  onLayoutChange,
  onChoose,
  onRetry,
  retrying,
}: {
  place: "peek" | "page"
  shop: ConsoleShop
  /** The Console session ended: only the links stay. */
  gone: boolean
  layout: SheetLayout
  showLayout: boolean
  onLayoutChange: (layout: SheetLayout) => void
  onChoose: (kind: ShopActionKind) => void
  onRetry: () => void
  retrying: boolean
}) {
  const { t } = useConsoleWords()
  const isMobile = useIsMobile()
  const layoutInMenu = showLayout && (place === "peek" || isMobile)
  const label = t("console.shop.more")
  return (
    <>
      {place === "page" && showLayout && !isMobile ? (
        <SheetLayoutMenu layout={layout} onLayoutChange={onLayoutChange} />
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            place === "peek" ? (
              <DatabaseBarButton aria-label={label} />
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={label}
              />
            )
          }
        >
          <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          {layoutInMenu ? (
            <>
              <SheetLayoutMenuItems
                layout={layout}
                onLayoutChange={onLayoutChange}
              />
              <DropdownMenuSeparator />
            </>
          ) : null}
          {gone ? null : (
            <ShopMenuActions
              shop={shop}
              onChoose={onChoose}
              onRetry={onRetry}
              retrying={retrying}
            />
          )}
          <DropdownMenuGroup>
            <DropdownMenuItem
              render={
                <Link
                  to="/console/activity"
                  search={{ shop: shop.business_id }}
                />
              }
            >
              <HugeiconsIcon icon={Activity01Icon} aria-hidden="true" />
              {t("console.shop.activity")}
            </DropdownMenuItem>
            {/* The full page is the shop page. */}
            {place === "page" ? null : (
              <DropdownMenuItem
                render={
                  <Link
                    to="/console/$businessId"
                    params={{ businessId: shop.business_id }}
                  />
                }
              >
                <HugeiconsIcon icon={FullScreenIcon} aria-hidden="true" />
                {t("console.shop.openPage")}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              onClick={() =>
                void copyRecordLink(
                  `/console?shop=${encodeURIComponent(shop.business_id)}`
                )
              }
            >
              <HugeiconsIcon icon={Link01Icon} aria-hidden="true" />
              Copy link
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

/**
 * The More menu's Console actions, as the shop's state allows them: the
 * approval choices while it waits, Retry after a failed creation, Suspend or
 * Reactivate, Sign out everyone in a ready shop, and the Internal tag.
 */
function ShopMenuActions({
  shop,
  onChoose,
  onRetry,
  retrying,
}: {
  shop: ConsoleShop
  onChoose: (kind: ShopActionKind) => void
  onRetry: () => void
  retrying: boolean
}) {
  const { t } = useConsoleWords()
  const may = useConsoleMay()
  const allowed = (kind: ShopActionKind) => may(SHOP_ACTION_CHANGE[kind])
  const waiting = isWaitingForApproval(shop)
  const kinds = shopMenuKinds(shop).filter(allowed)
  const showRetry = shop.status === "failed" && may("shop.retry_creation")
  if (kinds.length === 0 && !showRetry) return null
  const offers = (kind: ShopActionKind) => kinds.includes(kind)
  const waitingKinds = (
    ["approve", "askDetails", "resendApprover", "decline"] as const
  ).filter(offers)
  return (
    <>
      {waiting && waitingKinds.length > 0 ? (
        <DropdownMenuGroup>
          {offers("approve") ? (
            <DropdownMenuItem onClick={() => onChoose("approve")}>
              <HugeiconsIcon icon={CheckmarkCircle02Icon} aria-hidden="true" />
              {t("console.approveShop")}
            </DropdownMenuItem>
          ) : null}
          {offers("askDetails") ? (
            <DropdownMenuItem onClick={() => onChoose("askDetails")}>
              <HugeiconsIcon icon={MessageQuestionIcon} aria-hidden="true" />
              {t("console.shop.askDetails")}
            </DropdownMenuItem>
          ) : null}
          {offers("resendApprover") ? (
            <DropdownMenuItem onClick={() => onChoose("resendApprover")}>
              <HugeiconsIcon icon={MailSend01Icon} aria-hidden="true" />
              {t("console.shop.resendApprover")}
            </DropdownMenuItem>
          ) : null}
          {offers("decline") ? (
            <DropdownMenuItem
              variant="destructive"
              onClick={() => onChoose("decline")}
            >
              <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
              {t("console.shop.decline")}
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuGroup>
      ) : null}
      <DropdownMenuGroup>
        {showRetry ? (
          <DropdownMenuItem disabled={retrying} onClick={onRetry}>
            <HugeiconsIcon icon={RefreshIcon} aria-hidden="true" />
            {t("console.retry.action")}
          </DropdownMenuItem>
        ) : null}
        {offers("reactivate") ? (
          <DropdownMenuItem onClick={() => onChoose("reactivate")}>
            <HugeiconsIcon icon={PlayIcon} aria-hidden="true" />
            {t("console.shop.reactivate")}
          </DropdownMenuItem>
        ) : null}
        {offers("suspend") ? (
          <DropdownMenuItem
            variant="destructive"
            onClick={() => onChoose("suspend")}
          >
            <HugeiconsIcon icon={PauseIcon} aria-hidden="true" />
            {t("console.shop.suspend")}
          </DropdownMenuItem>
        ) : null}
        {offers("signOutAll") ? (
          <DropdownMenuItem
            variant="destructive"
            onClick={() => onChoose("signOutAll")}
          >
            <HugeiconsIcon icon={Logout01Icon} aria-hidden="true" />
            {t("console.shop.signOutAll")}
          </DropdownMenuItem>
        ) : null}
        {offers("offerExport") ? (
          <DropdownMenuItem onClick={() => onChoose("offerExport")}>
            <HugeiconsIcon icon={Download01Icon} aria-hidden="true" />
            {t("console.shop.offerExport")}
          </DropdownMenuItem>
        ) : null}
        {offers("markInternal") || offers("unmarkInternal") ? (
          <DropdownMenuItem
            onClick={() =>
              onChoose(shop.internal ? "unmarkInternal" : "markInternal")
            }
          >
            <HugeiconsIcon icon={Flag02Icon} aria-hidden="true" />
            {t(
              shop.internal
                ? "console.shop.unmarkInternal"
                : "console.shop.markInternal"
            )}
          </DropdownMenuItem>
        ) : null}
        {offers("close") ? (
          <DropdownMenuItem
            variant="destructive"
            onClick={() => onChoose("close")}
          >
            <HugeiconsIcon icon={StoreRemove01Icon} aria-hidden="true" />
            {t("console.shop.close")}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
    </>
  )
}

/**
 * The reason-asking actions the shop's state allows, before the operator's
 * role is checked. Closing is the step after a suspension (the server
 * refuses it otherwise).
 */
function shopMenuKinds(shop: ConsoleShop): ShopActionKind[] {
  const kinds: ShopActionKind[] = []
  if (isWaitingForApproval(shop))
    kinds.push("approve", "askDetails", "resendApprover", "decline")
  if (!shop.closed_at) kinds.push(shop.suspended_at ? "reactivate" : "suspend")
  if (shop.status === "ready" && !shop.closed_at)
    kinds.push("signOutAll", "offerExport")
  kinds.push(shop.internal ? "unmarkInternal" : "markInternal")
  if (shop.suspended_at && !shop.closed_at) kinds.push("close")
  return kinds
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
  rows,
}: {
  shop: ConsoleShop
  phone: string | null
  onApprove: () => void
  /** The full page lays the chips out in rows. */
  rows: boolean
}) {
  const words = useConsoleWords()
  const { t } = words
  const may = useConsoleMay()

  function chip(action: ShopAction): ReactNode {
    switch (action) {
      case "approve":
        return isWaitingForApproval(shop) && may("shop.approve") ? (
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
      rows={rows}
      chip={chip}
    />
  )
}

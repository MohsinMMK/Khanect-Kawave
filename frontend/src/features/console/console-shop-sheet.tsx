import {
  Activity01Icon,
  Call02Icon,
  Cancel01Icon,
  CheckmarkBadge01Icon,
  CheckmarkCircle02Icon,
  Download01Icon,
  Flag02Icon,
  FullScreenIcon,
  Logout01Icon,
  Mail01Icon,
  MailSend01Icon,
  MessageQuestionIcon,
  PauseIcon,
  PlayIcon,
  RefreshIcon,
  StoreRemove01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useEffect, useState, type ReactNode } from "react"

import { FormSheet } from "@/components/form-sheet"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import {
  RecordPage,
  RecordPageDetails,
  RecordPageIdentity,
} from "@/components/record-page"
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
  type SheetLayoutChoice,
  useRecordAddMode,
} from "@/components/record-sheet-model"
import { Button } from "@/components/ui/button"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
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
import { CONSOLE_ACTIONS_STORAGE_KEY } from "./console-register"
import { useConsoleEnded } from "./console-session"
import { ShopActionFlow } from "./console-shop-actions"
import { useRetryCreation } from "./console-shop-hooks"
import {
  ConsoleSessionEnded,
  ShopDetails,
  ShopSections,
  ShopStatus,
  ShopTile,
} from "./console-shop-profile"
import type { ShopActionKind } from "./console-action"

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
 * the Details, Users, Plan and Notes tabs. With `presentation="page"` (the
 * viewer chose Full page, or `/console/$businessId` was opened) the shop
 * fills the page instead: chips and details on the left, Users, Plan and
 * Notes on the right. The row's facts show
 * at once; the shop's detail is reread every 30 seconds while it is open.
 */
export function ConsoleShopSheet({
  businessId,
  row,
  onClose,
  sheetLayout,
  presentation = "drawer",
  onBack,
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
}) {
  const { t } = useConsoleWords()
  // A closing sheet keeps what it showed until it has slid away.
  const { open, viewId } = useRecordAddMode({ recordId: businessId })
  const page = presentation === "page"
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
  const headerActions =
    shown && !(page && gone) ? (
      <>
        {sheetLayout.showMenu ? (
          <SheetLayoutMenu
            layout={page ? "page" : "drawer"}
            onLayoutChange={sheetLayout.setLayout}
          />
        ) : null}
        <SheetMoreMenu label={t("console.shop.more")}>
          {gone ? null : (
            <ShopMenuActions
              shop={shown}
              onChoose={setAction}
              onRetry={retryCreation.retry}
              retrying={retryCreation.retrying}
            />
          )}
          <DropdownMenuGroup>
            <DropdownMenuItem
              render={
                <Link
                  to="/console/activity"
                  search={{ shop: shown.business_id }}
                />
              }
            >
              <HugeiconsIcon icon={Activity01Icon} aria-hidden="true" />
              {t("console.shop.activity")}
            </DropdownMenuItem>
            {/* The full page is the shop page. */}
            {page ? null : (
              <DropdownMenuItem
                render={
                  <Link
                    to="/console/$businessId"
                    params={{ businessId: shown.business_id }}
                  />
                }
              >
                <HugeiconsIcon icon={FullScreenIcon} aria-hidden="true" />
                {t("console.shop.openPage")}
              </DropdownMenuItem>
            )}
          </DropdownMenuGroup>
        </SheetMoreMenu>
      </>
    ) : undefined
  const approval = shown ? (
    <ShopActionFlow
      shop={shown}
      kind={action}
      onClose={() => setAction(null)}
    />
  ) : null

  if (page)
    return (
      <RecordPage
        label={t("console.detail.shop")}
        onBack={onBack ?? onClose}
        headerActions={headerActions}
        aside={
          shown && !state && !failed ? (
            <ShopSections
              key={shown.business_id}
              businessId={shown.business_id}
              shopName={shown.shop_name}
              layout="page"
              details={details}
              people={data}
              limits={data?.limits}
            />
          ) : undefined
        }
      >
        {shown && !state ? (
          <>
            <RecordPageIdentity
              leading={<ShopTile size="hero" />}
              title={shown.shop_name}
              description={<ShopStatus shop={shown} />}
            >
              {chips(true)}
            </RecordPageIdentity>
            <RecordPageDetails>
              {refreshAlert}
              {details}
            </RecordPageDetails>
          </>
        ) : (
          <div className="px-4 py-6 sm:px-6">{state}</div>
        )}
        {approval}
      </RecordPage>
    )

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
      headerRow={chips(false)}
      headerActions={headerActions ?? null}
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footer={null}
    >
      {viewId
        ? (state ?? (
            <div className="flex min-w-0 flex-col gap-4">
              {refreshAlert}
              {failed ? (
                details
              ) : shown ? (
                <ShopSections
                  key={shown.business_id}
                  businessId={shown.business_id}
                  shopName={shown.shop_name}
                  layout="sheet"
                  details={details}
                  people={data}
                  limits={data?.limits}
                />
              ) : null}
            </div>
          ))
        : null}
      {approval}
    </FormSheet>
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
  const waiting = isWaitingForApproval(shop)
  return (
    <>
      {waiting ? (
        <DropdownMenuGroup>
          <DropdownMenuItem onClick={() => onChoose("approve")}>
            <HugeiconsIcon icon={CheckmarkCircle02Icon} aria-hidden="true" />
            {t("console.approveShop")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onChoose("askDetails")}>
            <HugeiconsIcon icon={MessageQuestionIcon} aria-hidden="true" />
            {t("console.shop.askDetails")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onChoose("resendApprover")}>
            <HugeiconsIcon icon={MailSend01Icon} aria-hidden="true" />
            {t("console.shop.resendApprover")}
          </DropdownMenuItem>
          <DropdownMenuItem
            variant="destructive"
            onClick={() => onChoose("decline")}
          >
            <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
            {t("console.shop.decline")}
          </DropdownMenuItem>
        </DropdownMenuGroup>
      ) : null}
      <DropdownMenuGroup>
        {shop.status === "failed" ? (
          <DropdownMenuItem disabled={retrying} onClick={onRetry}>
            <HugeiconsIcon icon={RefreshIcon} aria-hidden="true" />
            {t("console.retry.action")}
          </DropdownMenuItem>
        ) : null}
        {shop.closed_at ? null : shop.suspended_at ? (
          <DropdownMenuItem onClick={() => onChoose("reactivate")}>
            <HugeiconsIcon icon={PlayIcon} aria-hidden="true" />
            {t("console.shop.reactivate")}
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem
            variant="destructive"
            onClick={() => onChoose("suspend")}
          >
            <HugeiconsIcon icon={PauseIcon} aria-hidden="true" />
            {t("console.shop.suspend")}
          </DropdownMenuItem>
        )}
        {shop.status === "ready" && !shop.closed_at ? (
          <DropdownMenuItem
            variant="destructive"
            onClick={() => onChoose("signOutAll")}
          >
            <HugeiconsIcon icon={Logout01Icon} aria-hidden="true" />
            {t("console.shop.signOutAll")}
          </DropdownMenuItem>
        ) : null}
        {shop.status === "ready" && !shop.closed_at ? (
          <DropdownMenuItem onClick={() => onChoose("offerExport")}>
            <HugeiconsIcon icon={Download01Icon} aria-hidden="true" />
            {t("console.shop.offerExport")}
          </DropdownMenuItem>
        ) : null}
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
        {/* Closing is the step after a suspension (the server refuses it otherwise). */}
        {shop.suspended_at && !shop.closed_at ? (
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
      rows={rows}
      chip={chip}
    />
  )
}

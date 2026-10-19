import {
  Activity01Icon,
  Calendar03Icon,
  CheckListIcon,
  CheckmarkBadge01Icon,
  Coins01Icon,
  Location01Icon,
  Mail01Icon,
  Call02Icon,
  PercentIcon,
  Store01Icon,
  UserCircleIcon,
  UserIcon,
  UserMultipleIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useState, type ReactNode } from "react"
import { toast } from "sonner"

import { IconTile } from "@/components/icon-tile"
import { LoadingBlock } from "@/components/query-state"
import { RecordPageTabs } from "@/components/record-page"
import {
  NotAdded,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import { StatusDot } from "@/components/register-cells"
import type { StatusTone } from "@/lib/status-tones"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { SectionTitle } from "@/components/workspace-heading"
import type { StepUpProof } from "@/lib/google-sign-in"

import { ApproveShopDialog } from "./approve-shop-dialog"
import {
  approveConsoleShop,
  consoleKeys,
  type ConsoleMember,
  type ConsoleShop,
  type ConsoleShopSetup,
} from "./console-api"
import {
  approvedViaLabel,
  businessTypeLabel,
  formatConsoleDate,
  formatConsoleDateTime,
  lastActiveLabel,
  lastActiveWhen,
  memberRoleLabel,
  memberStatusLabel,
  ownerWithEmail,
  taxStatusLabel,
  useConsoleWords,
  type ConsoleWords,
} from "./console-format"
import { STANDING_KEY, STANDING_TONE, shopStanding } from "./console-register"
import { useNow } from "./use-now"

/** Shown once the server says this person no longer has the Console. */
export function ConsoleUnavailable() {
  const { t } = useConsoleWords()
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

/** Where a shop stands, as registers and profiles show it: a dot and a word. */
export function ShopStatus({ shop }: { shop: ConsoleShop }) {
  const { t } = useConsoleWords()
  const standing = shopStanding(shop)
  return (
    <StatusDot tone={STANDING_TONE[standing]}>
      {t(STANDING_KEY[standing])}
    </StatusDot>
  )
}

/**
 * The shop's kind icon in its muted tile, sized for a table row, a sheet
 * header or the full page.
 */
export function ShopTile({ size }: { size: "row" | "header" | "hero" }) {
  if (size === "hero")
    return (
      <IconTile size="hero">
        <HugeiconsIcon icon={Store01Icon} aria-hidden="true" />
      </IconTile>
    )
  return (
    <IconTile size="sm" className={size === "row" ? "size-6" : "size-8"}>
      <HugeiconsIcon
        icon={Store01Icon}
        aria-hidden="true"
        className={size === "row" ? "size-4" : "size-5"}
      />
    </IconTile>
  )
}

/**
 * The approval dialog for one shop. Approving asks for the owner's proof,
 * then refreshes the list and the shell's waiting count, as before.
 */
export function ShopApproval({
  shop,
  open,
  onOpenChange,
}: {
  shop: ConsoleShop
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useConsoleWords()
  const queryClient = useQueryClient()

  async function approve(proof: StepUpProof) {
    const result = await approveConsoleShop(shop.business_id, proof)
    if (result.approved)
      toast.success(t("console.detail.approved", { name: shop.shop_name }))
    else toast.info(t("console.detail.alreadyApproved"))
    onOpenChange(false)
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: consoleKeys.shops }),
      queryClient.invalidateQueries({ queryKey: consoleKeys.summary }),
    ])
  }

  return (
    <ApproveShopDialog
      shop={shop}
      open={open}
      onOpenChange={onOpenChange}
      approve={approve}
    />
  )
}

type ShopSection = "details" | "users"

/**
 * The shop and how it was set up: the sheet's Details tab and the full
 * page's left column. Until the detail arrives the list row's facts show and
 * setup waits; when the detail could not be loaded only the row's facts
 * show, under the caller's error.
 */
export function ShopDetails({
  shop,
  setup,
  failed = false,
}: {
  shop: ConsoleShop
  /** `undefined` while the shop's detail is still loading. */
  setup: ConsoleShopSetup | null | undefined
  /** The shop's detail failed to load: setup is unknown. */
  failed?: boolean
}) {
  const words = useConsoleWords()
  const now = useNow()
  return (
    <RecordSections>
      <ShopFacts shop={shop} now={now} words={words} />
      {failed ? null : setup === undefined ? (
        <LoadingBlock label={words.t("console.detail.loading")} />
      ) : (
        <SetupDetails setup={setup} words={words} />
      )}
    </RecordSections>
  )
}

/**
 * One shop's tabs: Details (`details`, the `ShopDetails`) and Users in the
 * sheet; Users alone on the full page, which shows the details in its left
 * column. Users wait while the shop's detail loads.
 */
export function ShopSections({
  layout,
  details,
  members,
}: {
  layout: "sheet" | "page"
  details: ReactNode
  members: ConsoleMember[] | undefined
}) {
  const words = useConsoleWords()
  const { t } = words
  const now = useNow()
  const fullPage = layout === "page"
  const [section, setSection] = useState<ShopSection>("details")
  return (
    <Tabs
      value={fullPage ? "users" : section}
      onValueChange={(value) => setSection(value as ShopSection)}
      className="min-w-0"
    >
      <RecordPageTabs
        layout={layout}
        list={
          <TabsList variant="bar" aria-label={t("console.shop.sections")}>
            {fullPage ? null : (
              <TabsTrigger value="details">
                <HugeiconsIcon icon={UserCircleIcon} aria-hidden="true" />
                {t("console.shop.details")}
              </TabsTrigger>
            )}
            <TabsTrigger value="users">
              <HugeiconsIcon icon={UserMultipleIcon} aria-hidden="true" />
              {t("console.detail.users")}
            </TabsTrigger>
          </TabsList>
        }
      >
        {fullPage ? null : (
          <TabsContent value="details" className="mt-2">
            {details}
          </TabsContent>
        )}
        <TabsContent value="users" className={fullPage ? "mt-0" : "mt-2"}>
          {members === undefined ? (
            <LoadingBlock label={t("console.detail.loading")} />
          ) : (
            <ShopUsers members={members} now={now} words={words} />
          )}
        </TabsContent>
      </RecordPageTabs>
    </Tabs>
  )
}

function ShopFacts({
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
    <RecordSection title={t("console.detail.shop")}>
      <RecordRow icon={UserIcon} label={t("console.detail.owner")}>
        {ownerWithEmail(shop)}
      </RecordRow>
      <RecordRow icon={UserMultipleIcon} label={t("console.detail.users")}>
        {t("console.detail.usersActive", {
          active: shop.members_active,
          total: shop.members_total,
        })}
      </RecordRow>
      <RecordRow icon={Calendar03Icon} label={t("console.detail.created")}>
        {formatConsoleDate(shop.created_at, language)}
      </RecordRow>
      <RecordRow icon={CheckListIcon} label={t("console.detail.finishedSetup")}>
        {shop.setup_finished ? (
          shop.requested_at ? (
            formatConsoleDateTime(shop.requested_at, language)
          ) : (
            t("console.detail.yes")
          )
        ) : (
          <NotAdded>{t("console.detail.notYet")}</NotAdded>
        )}
      </RecordRow>
      {shop.access_status === "approved" ? (
        <RecordRow
          icon={CheckmarkBadge01Icon}
          label={t("console.detail.approvedFact")}
        >
          {`${
            shop.approved_at
              ? formatConsoleDateTime(shop.approved_at, language)
              : t("console.detail.yes")
          }${shop.approved_via ? ` · ${approvedViaLabel(shop.approved_via, t)}` : ""}`}
        </RecordRow>
      ) : null}
      <RecordRow icon={Activity01Icon} label={t("console.detail.lastActive")}>
        {lastActiveWhen(shop.last_seen_at, now, words)}
      </RecordRow>
    </RecordSection>
  )
}

function SetupDetails({
  setup,
  words: { t },
}: {
  setup: ConsoleShopSetup | null
  words: ConsoleWords
}) {
  const title = t("console.detail.setup")
  if (!setup)
    return (
      <section aria-label={title} className="flex min-w-0 flex-col gap-1">
        <SectionTitle size="sm" level={3}>
          {title}
        </SectionTitle>
        <p className="text-sm text-muted-foreground">
          {t("console.detail.setupMissing")}
        </p>
      </section>
    )
  const notGiven = <NotAdded>{t("console.detail.notGiven")}</NotAdded>
  return (
    <RecordSection title={title}>
      <RecordRow icon={Store01Icon} label={t("console.detail.businessType")}>
        {businessTypeLabel(setup.business_profile, t)}
      </RecordRow>
      <RecordRow icon={Coins01Icon} label={t("console.detail.currency")}>
        <bdi dir="ltr">{setup.base_currency}</bdi>
      </RecordRow>
      <RecordRow icon={PercentIcon} label={t("console.detail.taxStatus")}>
        {taxStatusLabel(setup.tax_status, t)}
      </RecordRow>
      <RecordRow icon={Location01Icon} label={t("console.detail.address")}>
        {setup.business_address || notGiven}
      </RecordRow>
      <RecordRow icon={Call02Icon} label={t("console.detail.phone")}>
        {setup.business_phone ? (
          <bdi dir="ltr">{setup.business_phone}</bdi>
        ) : (
          notGiven
        )}
      </RecordRow>
      <RecordRow icon={Mail01Icon} label={t("console.detail.email")}>
        {setup.business_email ? (
          <bdi dir="ltr" className="min-w-0 break-all">
            {setup.business_email}
          </bdi>
        ) : (
          notGiven
        )}
      </RecordRow>
    </RecordSection>
  )
}

const MEMBER_TONE: Record<ConsoleMember["status"], StatusTone> = {
  active: "success",
  suspended: "destructive",
  revoked: "muted",
}

function ShopUsers({
  members,
  now,
  words,
}: {
  members: ConsoleMember[]
  now: number
  words: ConsoleWords
}) {
  const { t, language } = words
  const title = t("console.detail.users")
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-1">
      <SectionTitle size="sm" level={3}>
        {title}
      </SectionTitle>
      {members.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("console.detail.noUsers")}
        </p>
      ) : (
        <ul className="flex min-w-0 flex-col divide-y divide-border text-sm">
          {members.map((member) => (
            <li
              key={member.identity_id}
              className="flex min-h-11 min-w-0 flex-col gap-1 py-2"
            >
              <span className="flex min-w-0 flex-wrap items-center gap-2">
                <bdi className="min-w-0 break-words text-foreground">
                  {member.display_name || member.email}
                </bdi>
                <StatusDot tone={MEMBER_TONE[member.status]}>
                  {memberStatusLabel(member.status, t)}
                </StatusDot>
              </span>
              <span className="min-w-0 break-words text-muted-foreground">
                {member.email} · {memberRoleLabel(member.role, t)}
              </span>
              <span className="text-muted-foreground">
                {t("console.detail.joined", {
                  date: formatConsoleDate(member.joined_at, language),
                })}{" "}
                · {lastActiveLabel(member.last_seen_at, now, words)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

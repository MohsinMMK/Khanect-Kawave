import {
  Note01Icon,
  Store01Icon,
  UserCircleIcon,
  UserMultipleIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Link } from "@tanstack/react-router"
import { useEffect, useState, type ReactNode } from "react"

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
import { Badge } from "@/components/ui/badge"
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

import {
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
import { useConsoleEnded } from "./console-session"
import { ShopNotes } from "./console-shop-notes"
import { useNow } from "./use-now"

/** Shown once the server says the Console session has ended. */
export function ConsoleSessionEnded() {
  const { t } = useConsoleWords()
  const ended = useConsoleEnded()
  // Rereading the operator lets the frame send the page to sign-in.
  useEffect(() => ended(), [ended])
  return (
    <Empty variant="compact" kind="read-only">
      <EmptyHeader>
        <EmptyTitle>{t("console.ended")}</EmptyTitle>
        <EmptyDescription>{t("console.endedNote")}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button
          role="link"
          nativeButton={false}
          variant="outline"
          render={<Link to="/console/sign-in" />}
        >
          {t("console.signIn.submit")}
        </Button>
      </EmptyContent>
    </Empty>
  )
}

/**
 * Where a shop stands, as registers and profiles show it: a dot and a word,
 * and the Internal tag on the owner's own test shop.
 */
export function ShopStatus({ shop }: { shop: ConsoleShop }) {
  const { t } = useConsoleWords()
  const standing = shopStanding(shop)
  const status = (
    <StatusDot tone={STANDING_TONE[standing]}>
      {t(STANDING_KEY[standing])}
    </StatusDot>
  )
  if (!shop.internal) return status
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-2">
      {status}
      <Badge variant="outline">{t("console.badge.internal")}</Badge>
    </span>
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

type ShopSection = "details" | "users" | "notes"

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
 * One shop's tabs: Details (`details`, the `ShopDetails`), Users and Notes
 * in the sheet; Users and Notes on the full page, which shows the details in
 * its left column. Users wait while the shop's detail loads.
 */
export function ShopSections({
  businessId,
  layout,
  details,
  members,
}: {
  businessId: string
  layout: "sheet" | "page"
  details: ReactNode
  members: ConsoleMember[] | undefined
}) {
  const words = useConsoleWords()
  const { t } = words
  const now = useNow()
  const fullPage = layout === "page"
  const [section, setSection] = useState<ShopSection>(
    fullPage ? "users" : "details"
  )
  return (
    <Tabs
      value={fullPage && section === "details" ? "users" : section}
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
            <TabsTrigger value="notes">
              <HugeiconsIcon icon={Note01Icon} aria-hidden="true" />
              {t("console.notes.tab")}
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
        <TabsContent value="notes" className={fullPage ? "mt-0" : "mt-2"}>
          <ShopNotes businessId={businessId} />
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
      <RecordRow label={t("console.detail.owner")}>
        {ownerWithEmail(shop)}
      </RecordRow>
      <RecordRow label={t("console.detail.users")}>
        {t("console.detail.usersActive", {
          active: shop.members_active,
          total: shop.members_total,
        })}
      </RecordRow>
      <RecordRow label={t("console.detail.created")}>
        {formatConsoleDate(shop.created_at, language)}
      </RecordRow>
      <RecordRow label={t("console.detail.finishedSetup")}>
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
        <RecordRow label={t("console.detail.approvedFact")}>
          {`${
            shop.approved_at
              ? formatConsoleDateTime(shop.approved_at, language)
              : t("console.detail.yes")
          }${shop.approved_via ? ` · ${approvedViaLabel(shop.approved_via, t)}` : ""}`}
        </RecordRow>
      ) : null}
      {shop.declined_at ? (
        <RecordRow label={t("console.detail.declined")}>
          {`${formatConsoleDateTime(shop.declined_at, language)}${
            shop.decline_reason ? ` · ${shop.decline_reason}` : ""
          }`}
        </RecordRow>
      ) : null}
      {shop.rerequest_count > 0 ? (
        <RecordRow label={t("console.detail.askedAgain")}>
          {t("console.detail.yes")}
        </RecordRow>
      ) : null}
      {shop.info_requested_at ? (
        <RecordRow label={t("console.detail.askedForDetails")}>
          {formatConsoleDateTime(shop.info_requested_at, language)}
        </RecordRow>
      ) : null}
      {shop.suspended_at ? (
        <RecordRow label={t("console.detail.suspended")}>
          {`${formatConsoleDateTime(shop.suspended_at, language)}${
            shop.suspended_reason ? ` · ${shop.suspended_reason}` : ""
          }`}
        </RecordRow>
      ) : null}
      {shop.status === "failed" && shop.last_error ? (
        <RecordRow label={t("console.detail.creationError")}>
          <bdi dir="ltr" className="min-w-0 font-mono break-all">
            {shop.last_error}
          </bdi>
        </RecordRow>
      ) : null}
      {shop.setup_nudged_at ? (
        <RecordRow label={t("console.detail.setupReminder")}>
          {formatConsoleDateTime(shop.setup_nudged_at, language)}
        </RecordRow>
      ) : null}
      <RecordRow label={t("console.detail.lastActive")}>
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
      <RecordRow label={t("console.detail.businessType")}>
        {businessTypeLabel(setup.business_profile, t)}
      </RecordRow>
      <RecordRow label={t("console.detail.currency")}>
        <bdi dir="ltr">{setup.base_currency}</bdi>
      </RecordRow>
      <RecordRow label={t("console.detail.taxStatus")}>
        {taxStatusLabel(setup.tax_status, t)}
      </RecordRow>
      <RecordRow label={t("console.detail.address")}>
        {setup.business_address || notGiven}
      </RecordRow>
      <RecordRow label={t("console.detail.phone")}>
        {setup.business_phone ? (
          <bdi dir="ltr">{setup.business_phone}</bdi>
        ) : (
          notGiven
        )}
      </RecordRow>
      <RecordRow label={t("console.detail.email")}>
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

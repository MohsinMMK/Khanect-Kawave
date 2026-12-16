import {
  Layers01Icon,
  Note01Icon,
  SparklesIcon,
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
  type ConsoleInvitation,
  type ConsoleMember,
  type ConsoleShop,
  type ConsoleShopLimits,
  type ConsoleShopSetup,
} from "./console-api"
import {
  approvedViaLabel,
  businessTypeLabel,
  formatConsoleDateTime,
  taxStatusLabel,
  useConsoleWords,
  type ConsoleWords,
} from "./console-format"
import { useConsoleEnded } from "./console-session"
import { ShopAi } from "./console-shop-ai"
import { ShopLimits } from "./console-shop-limits"
import { ShopNotes } from "./console-shop-notes"
import { ShopPeople } from "./console-shop-people"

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
 * The shop's kind icon in its muted tile, sized for a table row or the
 * peek's and the full page's large name.
 */
export function ShopTile({ size }: { size: "row" | "hero" }) {
  if (size === "hero")
    return (
      <IconTile size="hero">
        <HugeiconsIcon icon={Store01Icon} aria-hidden="true" />
      </IconTile>
    )
  return (
    <IconTile size="xs">
      <HugeiconsIcon icon={Store01Icon} aria-hidden="true" className="size-4" />
    </IconTile>
  )
}

type ShopSection = "details" | "users" | "limits" | "ai" | "notes"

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
  return (
    <RecordSections>
      <ShopFacts shop={shop} words={words} />
      {failed ? null : setup === undefined ? (
        <LoadingBlock label={words.t("console.detail.loading")} />
      ) : (
        <SetupDetails setup={setup} words={words} />
      )}
    </RecordSections>
  )
}

/**
 * One shop's tabs: Details (`details`, the `ShopDetails`: what the
 * register has no column for), Users, Plan, AI and Notes in the side peek;
 * Users, Plan, AI and Notes on the full page, which shows the details in its
 * left column under the properties. Users and Plan wait while the shop's
 * detail loads.
 */
export function ShopSections({
  businessId,
  shopName,
  layout,
  details,
  people,
  limits,
}: {
  businessId: string
  shopName: string
  layout: "sheet" | "page"
  details: ReactNode
  /** `undefined` while the shop's detail is still loading. */
  people:
    | { members: ConsoleMember[]; invitations: ConsoleInvitation[] }
    | undefined
  /** `undefined` while the shop's detail is still loading. */
  limits: ConsoleShopLimits | undefined
}) {
  const words = useConsoleWords()
  const { t } = words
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
          <TabsList variant="scroll" aria-label={t("console.shop.sections")}>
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
            <TabsTrigger value="limits">
              <HugeiconsIcon icon={Layers01Icon} aria-hidden="true" />
              {t("console.limits.tab")}
            </TabsTrigger>
            <TabsTrigger value="ai">
              <HugeiconsIcon icon={SparklesIcon} aria-hidden="true" />
              {t("console.nav.ai")}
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
          {people === undefined ? (
            <LoadingBlock label={t("console.detail.loading")} />
          ) : (
            <ShopPeople
              businessId={businessId}
              shopName={shopName}
              members={people.members}
              invitations={people.invitations}
            />
          )}
        </TabsContent>
        <TabsContent value="limits" className={fullPage ? "mt-0" : "mt-2"}>
          {limits === undefined ? (
            <LoadingBlock label={t("console.detail.loading")} />
          ) : (
            <ShopLimits
              businessId={businessId}
              shopName={shopName}
              limits={limits}
            />
          )}
        </TabsContent>
        <TabsContent value="ai" className={fullPage ? "mt-0" : "mt-2"}>
          <ShopAi businessId={businessId} shopName={shopName} />
        </TabsContent>
        <TabsContent value="notes" className={fullPage ? "mt-0" : "mt-2"}>
          <ShopNotes businessId={businessId} />
        </TabsContent>
      </RecordPageTabs>
    </Tabs>
  )
}

/**
 * What the register's columns do not show: how the shop was approved,
 * declined, asked, suspended or closed, its last records download, a failed
 * creation and the setup reminder. The owner, users, created, finished and
 * last-active facts are the properties above.
 */
function ShopFacts({
  shop,
  words,
}: {
  shop: ConsoleShop
  words: ConsoleWords
}) {
  const { t, language } = words
  const rows = [
    shop.access_status === "approved" ? (
      <RecordRow key="approved" label={t("console.detail.approvedFact")}>
        {`${
          shop.approved_at
            ? formatConsoleDateTime(shop.approved_at, language)
            : t("console.detail.yes")
        }${shop.approved_via ? ` · ${approvedViaLabel(shop.approved_via, t)}` : ""}`}
      </RecordRow>
    ) : null,
    shop.declined_at ? (
      <RecordRow key="declined" label={t("console.detail.declined")}>
        {`${formatConsoleDateTime(shop.declined_at, language)}${
          shop.decline_reason ? ` · ${shop.decline_reason}` : ""
        }`}
      </RecordRow>
    ) : null,
    shop.rerequest_count > 0 ? (
      <RecordRow key="again" label={t("console.detail.askedAgain")}>
        {t("console.detail.yes")}
      </RecordRow>
    ) : null,
    shop.info_requested_at ? (
      <RecordRow key="asked" label={t("console.detail.askedForDetails")}>
        {formatConsoleDateTime(shop.info_requested_at, language)}
      </RecordRow>
    ) : null,
    shop.suspended_at ? (
      <RecordRow key="suspended" label={t("console.detail.suspended")}>
        {`${formatConsoleDateTime(shop.suspended_at, language)}${
          shop.suspended_reason ? ` · ${shop.suspended_reason}` : ""
        }`}
      </RecordRow>
    ) : null,
    shop.closed_at ? (
      <RecordRow key="closed" label={t("console.detail.closed")}>
        {formatConsoleDateTime(shop.closed_at, language)}
      </RecordRow>
    ) : null,
    shop.last_export_at ? (
      <RecordRow key="export" label={t("console.detail.lastExport")}>
        {formatConsoleDateTime(shop.last_export_at, language)}
      </RecordRow>
    ) : null,
    shop.status === "failed" && shop.last_error ? (
      <RecordRow key="error" label={t("console.detail.creationError")}>
        <bdi dir="ltr" className="min-w-0 font-mono break-all">
          {shop.last_error}
        </bdi>
      </RecordRow>
    ) : null,
    shop.setup_nudged_at ? (
      <RecordRow key="reminder" label={t("console.detail.setupReminder")}>
        {formatConsoleDateTime(shop.setup_nudged_at, language)}
      </RecordRow>
    ) : null,
  ].filter((row) => row !== null)
  if (rows.length === 0) return null
  return <RecordSection title={t("console.detail.shop")}>{rows}</RecordSection>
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

import type { ReactNode } from "react"
import type { UseQueryResult } from "@tanstack/react-query"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"

import { HEADER_BAND_TITLE, HeaderBand } from "@/components/header-band"
import { PAGE_BLEED } from "@/components/page-bleed"
import { ErrorAlert } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { AskAgentButton } from "@/features/agents/ask-agent-button"
import { cn } from "cn"
import { useT } from "@/lib/i18n/i18n"

/*
 * A record's full page, the Full page layout of its sheet (the Customers
 * standard): it sits beside the sidebar like any page, laid out like a CRM
 * contact and banded like the sheet. The left column holds Back beside what
 * is open, the large picture and name, the one-tap actions and every detail;
 * the right holds the record's section tabs. Narrow screens, phones
 * included, stack the two columns. Its hooks (Back, opening the page from
 * the sheet) live in `record-page-model.ts`.
 */

/** The full page's bands meet the frame's edges, like the register header. */
const RECORD_PAGE_RULE = "border-sidebar dark:border-border"

/**
 * The page frame: the left column (`children`, under the header band) and
 * the sections beside it (`aside`). The header band matches the register's
 * and the drawer's (64px on phones, the header band wider): Back and `label`, then the
 * record's header actions (layout and More menus).
 */
export function RecordPage({
  label,
  backLabel,
  onBack,
  backDisabled = false,
  headerActions,
  aside,
  children,
}: {
  /** What is open, for example "Customer". Names the left column too. */
  label: string
  /** Back's words; the interface language's "Back" when left out. */
  backLabel?: string
  onBack: () => void
  /**
   * Back waits while a save or other command is in flight, so leaving
   * cannot drop an answer the record still needs.
   */
  backDisabled?: boolean
  /** The layout and More menus; left out while the record loads. */
  headerActions?: ReactNode
  /** The section tabs (`RecordPageTabs`), once the record is loaded. */
  aside?: ReactNode
  children: ReactNode
}) {
  const t = useT()
  return (
    <div
      className={cn(
        PAGE_BLEED,
        "@4xl/page-frame:-mb-8 @4xl/page-frame:grid @4xl/page-frame:min-h-svh @4xl/page-frame:grid-cols-[minmax(28rem,34rem)_minmax(0,1fr)]"
      )}
    >
      <section
        aria-label={label}
        className={`min-w-0 ${RECORD_PAGE_RULE} @4xl/page-frame:border-e`}
      >
        <HeaderBand className={`gap-3 ${RECORD_PAGE_RULE} px-4 sm:px-6`}>
          <Button
            type="button"
            variant="outline"
            disabled={backDisabled}
            onClick={onBack}
          >
            {backLabel ?? t("shell.back")}
          </Button>
          <p className={HEADER_BAND_TITLE}>{label}</p>
          <div className="ms-auto flex shrink-0 items-center gap-1 empty:hidden">
            {headerActions}
            <AskAgentButton />
          </div>
        </HeaderBand>
        {children}
      </section>
      {aside}
    </div>
  )
}

/**
 * The picture and name, large enough to read at a glance, then the one-tap
 * actions (`children`, the record's chips with `rows`); 16px below the
 * header line and 8px above the next, like the register's view row.
 */
export function RecordPageIdentity({
  leading,
  title,
  srOnlyTitle = false,
  description,
  children,
}: {
  /** The record's picture or avatar at its `hero` size. */
  leading?: ReactNode
  title: ReactNode
  /**
   * Keep the name as the page's heading for screen readers only, for a
   * record whose photo hero already shows who it is.
   */
  srOnlyTitle?: boolean
  /** A short state under the name, for example "Archived". */
  description?: ReactNode
  children?: ReactNode
}) {
  return (
    <div
      className={`flex min-w-0 flex-col gap-3 border-b ${RECORD_PAGE_RULE} px-4 pt-4 pb-2 sm:px-6 md:pb-0`}
    >
      <div className="flex min-w-0 items-center gap-4">
        {leading}
        <div className="min-w-0">
          <h1
            className={
              srOnlyTitle
                ? "sr-only"
                : "font-heading text-xl font-medium break-words"
            }
          >
            {title}
          </h1>
          {description ? (
            <p className="text-sm text-muted-foreground">{description}</p>
          ) : null}
        </div>
      </div>
      {children}
    </div>
  )
}

/** The left column's details under the identity band. */
export function RecordPageDetails({ children }: { children: ReactNode }) {
  const t = useT()
  return (
    <div className="flex min-w-0 flex-col gap-6 px-4 pt-4 pb-6 sm:px-6">
      {/* The sections' own headings sit under this one. */}
      <h2 className="sr-only">{t("record.details")}</h2>
      {children}
    </div>
  )
}

/**
 * A record's section tabs in either layout: in the sheet the list sits over
 * its panels; on the full page the list sits in a header band ruled like the
 * Back band beside it, and the panels take the page's padding. `list` is the
 * `TabsList`, `children` the `TabsContent` panels; both sit inside the
 * caller's `Tabs` root.
 */
export function RecordPageTabs({
  layout,
  list,
  children,
}: {
  layout: "sheet" | "page"
  list: ReactNode
  children: ReactNode
}) {
  if (layout === "sheet")
    return (
      <>
        {list}
        {children}
      </>
    )
  return (
    <>
      <HeaderBand className={`gap-0 ${RECORD_PAGE_RULE} px-4 sm:px-6`}>
        {/* Starts where the panel's text does. */}
        <div className="min-w-0">{list}</div>
      </HeaderBand>
      {/* With the tabs' own 8px gap, the panel starts 16px below the line,
          like the details beside it. */}
      <div className="px-4 pt-2 pb-6 sm:px-6">{children}</div>
    </>
  )
}

/**
 * The right column of a full page whose record has one section beside its
 * details (a payment's documents, a batch's stock): that section as the
 * band's only tab, so the page reads like those with several.
 */
export function RecordPageSection({
  icon,
  label,
  children,
}: {
  icon: IconSvgElement
  /** The tab's name, for example "Paid for". */
  label: string
  children: ReactNode
}) {
  return (
    <Tabs value="section" className="min-w-0">
      <RecordPageTabs
        layout="page"
        list={
          <TabsList variant="scroll" aria-label={`${label} section`}>
            <TabsTrigger value="section">
              <HugeiconsIcon icon={icon} aria-hidden="true" />
              {label}
            </TabsTrigger>
          </TabsList>
        }
      >
        <TabsContent value="section" className="mt-0">
          {children}
        </TabsContent>
      </RecordPageTabs>
    </Tabs>
  )
}

/** A failed refresh keeps the last known details, and says so. */
export function StaleRecordAlert({
  query,
  noun,
}: {
  query: UseQueryResult<unknown>
  /** The record in shop words, for example "customer". */
  noun: string
}) {
  if (!query.isError) return null
  const title = `${noun.charAt(0).toUpperCase()}${noun.slice(1)}`
  return (
    <ErrorAlert
      error={query.error}
      title={`${title} details may be out of date`}
      onRetry={() => void query.refetch()}
      isRetrying={query.isFetching}
      recovery={`This ${noun} could not be refreshed. Check the connection and try again.`}
    />
  )
}

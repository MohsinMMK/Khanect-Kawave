import { UserLock01Icon } from "@hugeicons/core-free-icons"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useId, useState } from "react"
import { toast } from "@/lib/toast"

import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import {
  RecordsTable,
  type RecordsTableColumn,
} from "@/components/records-table"
import { TextCell } from "@/components/register-cells"
import { TablePager } from "@/components/table-pager"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { SectionTitle } from "@/components/workspace-heading"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { useTablePaging } from "@/lib/register-state"

import {
  consoleGone,
  consoleKeys,
  fetchConsoleSignIns,
  runConsoleAccountAction,
  signOutConsoleShop,
  type ConsoleLockedPerson,
  type ConsoleOperator,
  type ConsoleSignedInShop,
} from "./console-api"
import {
  formatConsoleDateTime,
  formatConsoleNumber,
  useConsoleWords,
} from "./console-format"
import { useConsoleEnded } from "./console-session"
import { ConsoleActionDialog } from "./console-action"
import { SHOP_ACTION_WORDS, type ConsoleActionWords } from "./shop-action-words"

const UNLOCK_WORDS: ConsoleActionWords = {
  title: "console.person.unlock.title",
  description: "console.person.unlock.description",
  reason: "console.approve.reason",
  reasonRequired: "console.person.reasonRequired",
  submit: "console.person.unlock.submit",
  pending: "console.saving",
  failed: "console.person.failed",
}

type LockedRow = ConsoleLockedPerson & { id: string }
type SignedInRow = ConsoleSignedInShop & { id: string }

function lockedName(person: ConsoleLockedPerson): string {
  return person.display_name || person.email
}

/** The later of the two locks; a person is listed while either lasts. */
function lockedUntil(person: ConsoleLockedPerson): string | null {
  const ends = [person.code_locked_until, person.sign_in_blocked_until].filter(
    (value): value is string => Boolean(value)
  )
  return ends.sort().at(-1) ?? null
}

/**
 * Console › Sign-ins: wrong Console sign-ins today, the shop people locked
 * out (unlock clears both locks) and the shops with someone signed in now
 * (sign everyone out; the owners are emailed).
 */
export function ConsoleSignIns({ operator }: { operator: ConsoleOperator }) {
  const { t, language } = useConsoleWords()
  const ended = useConsoleEnded()
  const queryClient = useQueryClient()
  const watch = useQuery({
    queryKey: consoleKeys.signIns,
    queryFn: ({ signal }) => fetchConsoleSignIns(signal),
    refetchInterval: 60_000,
    retry: false,
  })
  const gone = consoleGone(watch.error)
  useEffect(() => {
    if (gone) ended()
  }, [ended, gone])
  const [unlocking, setUnlocking] = useState<ConsoleLockedPerson | null>(null)
  const [signingOut, setSigningOut] = useState<ConsoleSignedInShop | null>(null)
  const lockedId = useId()
  const signedInId = useId()
  // Both lists grow with the shops, so they page like every Console register.
  const lockedPaging = useTablePaging({
    rows: (watch.data?.locked ?? []).map((person) => ({
      ...person,
      id: person.identity_id,
    })),
    storageKey: "kawave.console.sign-ins.locked",
  })
  const { area: lockedArea } = lockedPaging
  const signedInPaging = useTablePaging({
    rows: (watch.data?.signed_in ?? []).map((shop) => ({
      ...shop,
      id: shop.business_id,
    })),
    storageKey: "kawave.console.sign-ins.signed-in",
  })
  const { area: signedInArea } = signedInPaging

  async function reread() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: consoleKeys.signIns }),
      queryClient.invalidateQueries({ queryKey: consoleKeys.shops }),
    ])
  }

  const lockedColumns: RecordsTableColumn<LockedRow>[] = [
    {
      id: "person",
      header: t("console.signIns.person"),
      width: "identity",
      cell: (person) => (
        <span className="flex min-w-0 flex-col">
          <TextCell value={lockedName(person)} />
          {person.display_name ? (
            <span className="truncate text-xs text-muted-foreground">
              <bdi>{person.email}</bdi>
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: "shops",
      header: t("console.signIns.shops"),
      hideOnMobile: true,
      cell: (person) => <TextCell value={person.shops.join(", ")} />,
    },
    {
      id: "until",
      header: t("console.signIns.until"),
      cell: (person) => {
        const until = lockedUntil(person)
        return until ? (
          <span className="whitespace-nowrap tabular-nums">
            {formatConsoleDateTime(until, language, operator.time_zone)}
          </span>
        ) : (
          "—"
        )
      },
    },
    {
      id: "unlock",
      header: t("console.signIns.unlock"),
      kind: "actions",
      cell: (person) => (
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label={t("console.signIns.unlockFor", {
            name: lockedName(person),
          })}
          onClick={(event) => {
            event.stopPropagation()
            setUnlocking(person)
          }}
        >
          {t("console.signIns.unlock")}
        </Button>
      ),
    },
  ]

  const signedInColumns: RecordsTableColumn<SignedInRow>[] = [
    {
      id: "shop",
      header: t("console.signIns.shop"),
      width: "identity",
      cell: (shop) => (
        <span className="flex min-w-0 items-center gap-2">
          <TextCell value={shop.shop_name} />
          {shop.internal ? (
            <Badge variant="secondary">{t("console.signIns.internal")}</Badge>
          ) : null}
        </span>
      ),
    },
    {
      id: "people",
      header: t("console.signIns.people"),
      numeric: true,
      cell: (shop) => formatConsoleNumber(shop.people, language),
    },
    {
      id: "sessions",
      header: t("console.signIns.sessions"),
      numeric: true,
      hideOnMobile: true,
      cell: (shop) => formatConsoleNumber(shop.sessions, language),
    },
    {
      id: "signOut",
      header: t("console.signIns.signOut"),
      kind: "actions",
      cell: (shop) => (
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label={t("console.signIns.signOutFor", { name: shop.shop_name })}
          onClick={(event) => {
            event.stopPropagation()
            setSigningOut(shop)
          }}
        >
          {t("console.signIns.signOut")}
        </Button>
      ),
    },
  ]

  const signOutWords = SHOP_ACTION_WORDS.signOutAll

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <WorkspaceToolbar
        titleBand
        title={t("console.nav.signIns")}
        titleIcon={UserLock01Icon}
        moreLabel={t("console.signIns.more")}
        moreActions={[
          {
            label: t("console.signIns.refresh"),
            onSelect: () => void watch.refetch(),
          },
        ]}
      />
      {watch.isPending || gone ? (
        <LoadingBlock label={t("console.signIns.loading")} />
      ) : watch.isError && !watch.data ? (
        <ErrorAlert
          error={watch.error}
          title={t("console.signIns.loadFailed")}
          onRetry={() => void watch.refetch()}
          isRetrying={watch.isFetching}
        />
      ) : (
        <>
          <div className="flex min-w-0 items-center justify-between gap-3 border-y py-3 text-sm">
            <p className="flex min-w-0 flex-col">
              <span className="font-medium">
                {t("console.signIns.consoleFailed")}
              </span>
              <span className="text-muted-foreground">
                {t("console.signIns.consoleFailedHint")}
              </span>
            </p>
            <p className="text-base font-medium tabular-nums">
              {formatConsoleNumber(watch.data.console_failed_day, language)}
            </p>
          </div>
          <section
            aria-labelledby={lockedId}
            className="flex min-w-0 flex-col gap-3"
          >
            <SectionTitle id={lockedId} size="sm">
              {t("console.signIns.locked")}
            </SectionTitle>
            {watch.data.locked.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("console.signIns.locked.none")}
              </p>
            ) : (
              <div ref={lockedArea} className="flex flex-col">
                <RecordsTable
                  fit={false}
                  density="register"
                  rows={lockedPaging.rows}
                  columns={lockedColumns}
                  caption={t("console.signIns.locked.caption")}
                  pinFirstColumn
                  pager={<TablePager {...lockedPaging.pager} />}
                />
              </div>
            )}
          </section>
          <section
            aria-labelledby={signedInId}
            className="flex min-w-0 flex-col gap-3"
          >
            <SectionTitle id={signedInId} size="sm">
              {t("console.signIns.signedIn")}
            </SectionTitle>
            {watch.data.signed_in.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("console.signIns.signedIn.none")}
              </p>
            ) : (
              <div ref={signedInArea} className="flex flex-col">
                <RecordsTable
                  fit={false}
                  density="register"
                  rows={signedInPaging.rows}
                  columns={signedInColumns}
                  caption={t("console.signIns.signedIn.caption")}
                  pinFirstColumn
                  pager={<TablePager {...signedInPaging.pager} />}
                />
              </div>
            )}
          </section>
        </>
      )}
      <ConsoleActionDialog
        words={UNLOCK_WORDS}
        title={
          unlocking
            ? t(UNLOCK_WORDS.title, { name: lockedName(unlocking) })
            : ""
        }
        description={t(UNLOCK_WORDS.description)}
        open={unlocking !== null}
        onOpenChange={(open) => {
          if (!open) setUnlocking(null)
        }}
        run={async (action) => {
          if (!unlocking) return
          await runConsoleAccountAction(unlocking.identity_id, "unlock", action)
          toast.success(
            t("console.person.unlock.done", { name: lockedName(unlocking) })
          )
          setUnlocking(null)
          await reread()
        }}
      />
      <ConsoleActionDialog
        words={signOutWords}
        title={
          signingOut
            ? t(signOutWords.title, { name: signingOut.shop_name })
            : ""
        }
        description={t(signOutWords.description, {
          owner: t("console.signOutShop.theOwners"),
        })}
        open={signingOut !== null}
        onOpenChange={(open) => {
          if (!open) setSigningOut(null)
        }}
        run={async (action) => {
          if (!signingOut) return
          const result = await signOutConsoleShop(
            signingOut.business_id,
            action
          )
          toast.success(
            t(
              result.sessions_ended === 1
                ? "console.signOutShop.doneOne"
                : "console.signOutShop.doneMany",
              { name: signingOut.shop_name, count: result.sessions_ended }
            )
          )
          setSigningOut(null)
          await reread()
        }}
      />
    </div>
  )
}

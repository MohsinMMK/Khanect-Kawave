import {
  Clock01Icon,
  Logout01Icon,
  LockPasswordIcon,
  Mail01Icon,
  Store01Icon,
  UserGroupIcon,
  UserLock01Icon,
} from "@hugeicons/core-free-icons"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useMemo, useState } from "react"
import { toast } from "@/lib/toast"

import {
  DatabaseReadCell,
  DatabaseTextCell,
} from "@/components/database/database-cells"
import type { DatabaseFace } from "@/components/database/database-layouts"
import {
  makeView,
  type DatabaseColumn,
  type DatabaseView,
} from "@/components/database/database-model"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { IconTile } from "@/components/icon-tile"
import { Badge } from "@/components/ui/badge"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { HugeiconsIcon } from "@hugeicons/react"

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
  type ConsoleWords,
} from "./console-format"
import { ConsoleList } from "./console-list"
import { ConsoleChipButton, ConsoleChips } from "./console-peek"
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

const LOCKED_VIEWS_STORAGE_KEY = "kawave.console.sign-ins.locked.views.v1"
const SIGNED_IN_VIEWS_STORAGE_KEY = "kawave.console.sign-ins.signed-in.views.v1"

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

function tile(icon: typeof Store01Icon) {
  return (
    <IconTile size="xs">
      <HugeiconsIcon icon={icon} aria-hidden="true" className="size-4" />
    </IconTile>
  )
}

function lockedColumns(
  { t, language }: ConsoleWords,
  timeZone: string
): DatabaseColumn<ConsoleLockedPerson>[] {
  const until = (person: ConsoleLockedPerson) => {
    const end = lockedUntil(person)
    return end ? formatConsoleDateTime(end, language, timeZone) : ""
  }
  return [
    {
      id: "person",
      type: "text",
      label: t("console.signIns.person"),
      icon: UserLock01Icon,
      width: 220,
      title: true,
      sortable: true,
      value: lockedName,
      cell: (person, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {tile(UserLock01Icon)}
          <DatabaseTextCell
            title
            value={lockedName(person)}
            label={t("console.signIns.person")}
            wrapped={wrapped}
          />
        </span>
      ),
    },
    {
      id: "email",
      type: "email",
      label: t("console.team.email"),
      icon: Mail01Icon,
      width: 240,
      value: (person) => (person.display_name ? person.email : ""),
      cell: (person, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi dir="ltr">{person.display_name ? person.email : ""}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "shops",
      type: "tags",
      filterValue: (person: ConsoleLockedPerson) => person.shops,
      label: t("console.signIns.shops"),
      icon: Store01Icon,
      width: 240,
      value: (person) => person.shops.join(", "),
      cell: (person, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi>{person.shops.join(", ")}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "until",
      type: "date",
      label: t("console.signIns.until"),
      icon: Clock01Icon,
      width: 190,
      sortable: true,
      value: lockedUntil,
      preview: until,
      cell: (person, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>{until(person)}</DatabaseReadCell>
      ),
    },
  ]
}

function signedInColumns({
  t,
  language,
}: ConsoleWords): DatabaseColumn<ConsoleSignedInShop>[] {
  return [
    {
      id: "shop",
      type: "text",
      label: t("console.signIns.shop"),
      icon: Store01Icon,
      width: 240,
      title: true,
      sortable: true,
      value: (shop) => shop.shop_name,
      cell: (shop, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {tile(Store01Icon)}
          <DatabaseTextCell
            title
            value={shop.shop_name}
            label={t("console.signIns.shop")}
            wrapped={wrapped}
          />
          {shop.internal ? (
            <Badge variant="secondary">{t("console.signIns.internal")}</Badge>
          ) : null}
        </span>
      ),
    },
    {
      id: "people",
      type: "number",
      label: t("console.signIns.people"),
      icon: UserGroupIcon,
      width: 130,
      numeric: true,
      sortable: true,
      value: (shop) => shop.people,
      preview: (shop) => formatConsoleNumber(shop.people, language),
      cell: (shop) => (
        <DatabaseReadCell numeric>
          {formatConsoleNumber(shop.people, language)}
        </DatabaseReadCell>
      ),
    },
    {
      id: "sessions",
      type: "number",
      label: t("console.signIns.sessions"),
      icon: LockPasswordIcon,
      width: 130,
      numeric: true,
      sortable: true,
      value: (shop) => shop.sessions,
      preview: (shop) => formatConsoleNumber(shop.sessions, language),
      cell: (shop) => (
        <DatabaseReadCell numeric>
          {formatConsoleNumber(shop.sessions, language)}
        </DatabaseReadCell>
      ),
    },
  ]
}

const lockedFace = (person: ConsoleLockedPerson): DatabaseFace => ({
  title: lockedName(person),
  leading: tile(UserLock01Icon),
  subtitle: person.display_name ? <bdi>{person.email}</bdi> : undefined,
})

const signedInFace = (shop: ConsoleSignedInShop): DatabaseFace => ({
  title: shop.shop_name,
  leading: tile(Store01Icon),
})

/**
 * Console › Sign-ins: wrong Console sign-ins today, the shop people locked
 * out (unlock clears both locks) and the shops with someone signed in now
 * (sign everyone out; the owners are emailed). Both lists are shared
 * database registers (DESIGN.md "Database views") that open a side peek;
 * Unlock and Sign everyone out are its chips and ask why.
 */
export function ConsoleSignIns({ operator }: { operator: ConsoleOperator }) {
  const words = useConsoleWords()
  const { t, language } = words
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
  // One peek at a time across the two lists.
  const [peek, setPeek] = useState<{
    list: "locked" | "signedIn"
    id: string
  } | null>(null)

  async function reread() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: consoleKeys.signIns }),
      queryClient.invalidateQueries({ queryKey: consoleKeys.shops }),
    ])
  }

  const lockedDefaults = useMemo<readonly DatabaseView[]>(
    () => [
      makeView({
        id: "all",
        name: t("console.signIns.locked"),
        layout: "table",
        sort: { column: "until", dir: "desc" },
      }),
    ],
    [t]
  )
  const signedInDefaults = useMemo<readonly DatabaseView[]>(
    () => [
      makeView({
        id: "all",
        name: t("console.signIns.signedIn"),
        layout: "table",
      }),
    ],
    [t]
  )
  const lockedCols = useMemo(
    () => lockedColumns(words, operator.time_zone),
    [words, operator.time_zone]
  )
  const signedInCols = useMemo(() => signedInColumns(words), [words])

  const signOutWords = SHOP_ACTION_WORDS.signOutAll
  const refresh = {
    label: t("console.signIns.refresh"),
    onSelect: () => void watch.refetch(),
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <WorkspaceToolbar
        titleBand
        title={t("console.nav.signIns")}
        titleIcon={UserLock01Icon}
        moreLabel={t("console.signIns.more")}
        moreActions={[refresh]}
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
            <p className="text-sm font-medium tabular-nums">
              {formatConsoleNumber(watch.data.console_failed_day, language)}
            </p>
          </div>
          <ConsoleList<ConsoleLockedPerson>
            section
            label="Console locked out"
            title={t("console.signIns.locked")}
            titleIcon={UserLock01Icon}
            noun={["person", "people"]}
            storageKey={LOCKED_VIEWS_STORAGE_KEY}
            defaults={lockedDefaults}
            columns={lockedCols}
            rows={watch.data.locked}
            peekId={peek?.list === "locked" ? peek.id : null}
            onPeekChange={(id) => setPeek(id ? { list: "locked", id } : null)}
            rowId={(person) => person.identity_id}
            rowLabel={(person) => `${lockedName(person)}, ${person.email}`}
            face={lockedFace}
            searchText={(person) =>
              `${person.display_name} ${person.email} ${person.shops.join(" ")}`
            }
            emptyIcon={UserLock01Icon}
            emptyTitle={t("console.signIns.locked.none")}
            peek={{
              noun: "person",
              label: (person) =>
                `${lockedName(person)}, ${t("console.signIns.locked.caption")}`,
              title: lockedName,
              titleLabel: t("console.signIns.person"),
              propertiesLabel: t("console.signIns.locked.caption"),
              leading: tile(UserLock01Icon),
              chips: (person) => (
                <ConsoleChips label={t("console.signIns.locked")}>
                  <ConsoleChipButton
                    icon={LockPasswordIcon}
                    label={t("console.signIns.unlock")}
                    accessibleLabel={t("console.signIns.unlockFor", {
                      name: lockedName(person),
                    })}
                    onClick={() => setUnlocking(person)}
                  />
                </ConsoleChips>
              ),
            }}
          />
          <ConsoleList<ConsoleSignedInShop>
            section
            label="Console signed in"
            title={t("console.signIns.signedIn")}
            titleIcon={UserLock01Icon}
            noun={["shop", "shops"]}
            storageKey={SIGNED_IN_VIEWS_STORAGE_KEY}
            defaults={signedInDefaults}
            columns={signedInCols}
            rows={watch.data.signed_in}
            peekId={peek?.list === "signedIn" ? peek.id : null}
            onPeekChange={(id) => setPeek(id ? { list: "signedIn", id } : null)}
            rowId={(shop) => shop.business_id}
            rowLabel={(shop) => shop.shop_name}
            face={signedInFace}
            searchText={(shop) => shop.shop_name}
            emptyIcon={Store01Icon}
            emptyTitle={t("console.signIns.signedIn.none")}
            peek={{
              noun: "shop",
              label: (shop) =>
                `${shop.shop_name}, ${t("console.signIns.signedIn.caption")}`,
              title: (shop) => shop.shop_name,
              titleLabel: t("console.signIns.shop"),
              propertiesLabel: t("console.signIns.signedIn.caption"),
              leading: tile(Store01Icon),
              chips: (shop) => (
                <ConsoleChips label={t("console.signIns.signedIn")}>
                  <ConsoleChipButton
                    icon={Logout01Icon}
                    label={t("console.signIns.signOut")}
                    accessibleLabel={t("console.signIns.signOutFor", {
                      name: shop.shop_name,
                    })}
                    onClick={() => setSigningOut(shop)}
                  />
                </ConsoleChips>
              ),
            }}
          />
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

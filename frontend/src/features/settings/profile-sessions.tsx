import {
  ComputerIcon,
  LaptopIcon,
  SmartPhone01Icon,
  Tablet01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query"
import { useState } from "react"
import { toast } from "@/lib/toast"

import { ErrorAlert } from "@/components/query-state"
import {
  SettingsGroup,
  SettingsList,
  SettingsListIcon,
  SettingsListItem,
} from "@/components/settings-rows"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { describeDevice, type DeviceKind } from "@/lib/device-label"
import { ApiRequestError } from "@/lib/http"
import { useLanguage, useT } from "@/lib/i18n/i18n"
import {
  fetchSignedInSessions,
  formatLastActive,
  formatSignedInAt,
  profileQueryKeys,
  signOutOtherSessions,
  signOutSession,
  type MyBusiness,
  type SignedInSession,
  type SignedInSessionList,
} from "@/lib/profile-api"

const DEVICE_ICONS: Record<DeviceKind, typeof ComputerIcon> = {
  laptop: LaptopIcon,
  desktop: ComputerIcon,
  phone: SmartPhone01Icon,
  tablet: Tablet01Icon,
}

/** A missing sign-in is already signed out. */
function alreadyGone(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 404
}

/** Where a sessions list reads its sign-ins and signs them out. */
export type SessionSource<Data> = {
  queryKey: QueryKey
  load: (signal: AbortSignal) => Promise<Data>
  sessions: (data: Data) => readonly SignedInSession[]
  signOutOne: (sessionId: string) => Promise<unknown>
  signOutOthers: () => Promise<unknown>
}

const SHOP_SESSIONS: SessionSource<SignedInSessionList> = {
  queryKey: profileQueryKeys.sessions(),
  load: fetchSignedInSessions,
  sessions: (data) => data.sessions,
  signOutOne: signOutSession,
  signOutOthers: signOutOtherSessions,
}

/**
 * Settings › Security › Active sessions: each live sign-in of this person,
 * named by its device and browser (“Mac · Chrome”, “iPhone · Safari”) with
 * when it was last used and started, the current one marked. Others can be
 * signed out one by one, or all at once in one server call.
 */
export function ProfileSessions({
  businesses,
}: {
  /** Shop names for managed sign-ins; omitted for single-shop accounts. */
  businesses?: readonly MyBusiness[]
}) {
  const t = useT()
  return (
    <SessionsGroup
      source={SHOP_SESSIONS}
      description={t("settings.profile.sessionsHelp")}
      businesses={businesses}
    />
  )
}

/** The active sessions group over any account's sign-ins (the Console's too). */
export function SessionsGroup<Data>({
  source,
  description,
  businesses,
}: {
  source: SessionSource<Data>
  description: string
  businesses?: readonly MyBusiness[]
}) {
  const t = useT()
  const language = useLanguage()
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState<string | null>(null)
  const [failure, setFailure] = useState<unknown>(null)
  const [confirmOthers, setConfirmOthers] = useState(false)
  const queryKey = source.queryKey
  const sessions = useQuery({
    queryKey,
    queryFn: ({ signal }) => source.load(signal),
    retry: false,
  })
  const rows = sessions.data ? source.sessions(sessions.data) : []

  function deviceTitle(session: SignedInSession): string {
    const label = describeDevice(session.user_agent)
    const device = t(`settings.security.device.${label.device}`)
    return label.browser ? `${device} · ${label.browser}` : device
  }
  const others = rows.filter((session) => !session.current)
  // “Active … ago” is measured from when the list was read, not each render.
  const now = sessions.dataUpdatedAt
  const showShop = (businesses?.length ?? 0) > 1

  function shopName(session: SignedInSession): string | null {
    if (!showShop) return null
    const shop = businesses?.find(
      (business) => business.business_id === session.business_id
    )
    return shop
      ? (shop.display_name ?? t("settings.profile.unnamedShop"))
      : null
  }

  async function signOut(targets: SignedInSession[], scope: string) {
    if (busy || !targets.length) return
    setBusy(scope)
    setFailure(null)
    let firstError: unknown = null
    if (scope === "others") {
      try {
        await source.signOutOthers()
      } catch (error) {
        firstError = error
      }
    } else {
      for (const session of targets) {
        try {
          await source.signOutOne(session.session_id)
        } catch (error) {
          if (!alreadyGone(error) && !firstError) firstError = error
        }
      }
    }
    await queryClient.invalidateQueries({ queryKey })
    setBusy(null)
    if (firstError) setFailure(firstError)
    else
      toast.success(
        scope === "others"
          ? t("settings.profile.signedOutOthers")
          : t("settings.profile.signedOutOne")
      )
  }

  return (
    <SettingsGroup
      title={t("settings.profile.sessions")}
      description={description}
      action={
        others.length ? (
          <Button
            type="button"
            variant="ghost"
            disabled={busy !== null}
            aria-busy={busy === "others" || undefined}
            onClick={() => setConfirmOthers(true)}
          >
            {busy === "others" ? (
              <>
                <Spinner data-icon="inline-start" aria-hidden="true" />
                {t("settings.profile.signingOut")}
              </>
            ) : (
              t("settings.profile.signOutOthers")
            )}
          </Button>
        ) : undefined
      }
    >
      {sessions.isPending ? (
        <div
          role="status"
          aria-label={t("settings.profile.sessionsLoading")}
          className="flex flex-col gap-2"
        >
          <Skeleton className="h-5 w-2/3" />
          <Skeleton className="h-5 w-1/2" />
        </div>
      ) : sessions.isError ? (
        <div>
          <ErrorAlert
            error={sessions.error}
            title={t("settings.profile.sessionsUnavailable")}
            onRetry={() => void sessions.refetch()}
            isRetrying={sessions.isFetching}
          />
        </div>
      ) : (
        <SettingsList aria-label={t("settings.profile.sessions")}>
          {rows.map((session) => {
            const signedIn = formatSignedInAt(session.created_at, language)
            const active = formatLastActive(
              session.last_seen_at,
              now,
              language,
              t
            )
            const shop = shopName(session)
            const title = deviceTitle(session)
            return (
              <SettingsListItem
                key={session.session_id}
                media={
                  <SettingsListIcon>
                    <HugeiconsIcon
                      icon={
                        DEVICE_ICONS[describeDevice(session.user_agent).kind]
                      }
                    />
                  </SettingsListIcon>
                }
                title={title}
                description={[
                  session.current ? t("settings.profile.thisDevice") : null,
                  shop
                    ? t("settings.profile.activeWithShop", {
                        time: active,
                        shop,
                      })
                    : t("settings.profile.active", { time: active }),
                  t("settings.profile.signedIn", { date: signedIn }),
                ]
                  .filter(Boolean)
                  .join(" · ")}
                actions={
                  session.current ? null : (
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={busy !== null}
                      aria-label={t("settings.profile.signOutNamed", {
                        device: title,
                        date: signedIn,
                      })}
                      onClick={() =>
                        void signOut([session], session.session_id)
                      }
                    >
                      {busy === session.session_id ? (
                        <Spinner data-icon="inline-start" aria-hidden="true" />
                      ) : null}
                      {t("settings.profile.signOut")}
                    </Button>
                  )
                }
              />
            )
          })}
        </SettingsList>
      )}
      {sessions.isSuccess && !others.length ? (
        <p className="text-sm text-muted-foreground">
          {t("settings.profile.sessionsEmpty")}
        </p>
      ) : null}
      {failure ? (
        <div>
          <ErrorAlert
            error={failure}
            title={t("settings.profile.signOutFailed")}
          />
        </div>
      ) : null}
      <AlertDialog open={confirmOthers} onOpenChange={setConfirmOthers}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("settings.profile.signOutOthersTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("settings.profile.signOutOthersDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel type="button">
              {t("settings.profile.signOutCancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              type="button"
              variant="destructive"
              onClick={() => {
                // The button under the list shows the progress.
                setConfirmOthers(false)
                void signOut(others, "others")
              }}
            >
              {t("settings.profile.signOutOthers")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsGroup>
  )
}

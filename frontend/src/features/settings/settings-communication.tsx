import { InformationCircleIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "@/lib/toast"

import { ErrorAlert } from "@/components/query-state"
import { SettingsGroup, SettingsRow } from "@/components/settings-rows"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import {
  accountQueryKeys,
  fetchNotificationSettings,
  saveNotificationPreferences,
  type NotificationKey,
  type NotificationPreferences,
  type NotificationSettings,
} from "@/lib/account-api"
import { useAuth } from "@/lib/auth"
import { useT } from "@/lib/i18n/i18n"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import { errorMessage } from "./settings-model"
import { NotificationChannels } from "./settings-notification-channels"
import { SectionHeader } from "./settings-chrome"

/** The emails a person can choose, in the order they are listed. */
const NOTIFICATION_KEYS = [
  "payment_received",
  "invoice_overdue",
  "quote_decided",
  "weekly_summary",
] as const satisfies ReadonlyArray<NotificationKey>

function preferencesOf(
  settings: NotificationSettings
): NotificationPreferences {
  return {
    payment_received: settings.payment_received,
    invoice_overdue: settings.invoice_overdue,
    quote_decided: settings.quote_decided,
    weekly_summary: settings.weekly_summary,
  }
}

/**
 * The shop emails the signed-in person gets, for a server without the
 * in-app and email channels yet. Each switch saves at once; the server
 * sends them through the outbox only to a verified email and only while
 * the person can read sales documents.
 */
function EmailOnlyNotifications() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const queryKey = accountQueryKeys.notifications()
  const settings = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchNotificationSettings(signal),
    retry: false,
  })
  const readsSales =
    user?.role === "owner" ||
    (user?.capabilities?.includes("sales_document_read") ?? false)

  const saveKey = [...queryKey, "save"]
  // Saves run one at a time in the order the switches moved, and each sends
  // every switch, so the last one leaves the server on what the screen shows.
  // While a later save waits, an earlier one leaves the screen alone.
  const laterSaveWaiting = () =>
    queryClient.isMutating({ mutationKey: saveKey }) > 1
  const save = useMutation({
    mutationKey: saveKey,
    scope: { id: "notification-preferences" },
    mutationFn: saveNotificationPreferences,
    onMutate: async (next: NotificationPreferences) => {
      await queryClient.cancelQueries({ queryKey })
      const previous = queryClient.getQueryData<NotificationSettings>(queryKey)
      if (previous) {
        queryClient.setQueryData<NotificationSettings>(queryKey, {
          ...previous,
          ...next,
        })
      }
      return { previous }
    },
    onSuccess: (saved) => {
      if (!laterSaveWaiting()) queryClient.setQueryData(queryKey, saved)
      toast.success(t("settings.communication.saved"))
    },
    onError: (error, _next, context) => {
      if (!laterSaveWaiting()) {
        if (context?.previous)
          queryClient.setQueryData(queryKey, context.previous)
        // An earlier save may have failed too; read back what was kept.
        void queryClient.invalidateQueries({ queryKey })
      }
      toast.error(
        t("settings.communication.notSaved", { reason: errorMessage(error) })
      )
    },
  })

  function toggle(key: NotificationKey, on: boolean) {
    if (!settings.data) return
    save.mutate({ ...preferencesOf(settings.data), [key]: on })
  }

  const data = settings.data

  return (
    <>
      {data && !data.email_available ? (
        <Alert>
          <HugeiconsIcon icon={InformationCircleIcon} aria-hidden="true" />
          <AlertTitle>{t("settings.communication.noEmail")}</AlertTitle>
          <AlertDescription>
            {t("settings.communication.noEmailHelp")}
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Switches stay enabled while saving, so focus stays on the one pressed. */}
      <SettingsGroup
        aria-busy={save.isPending || undefined}
        title={t("settings.communication.group")}
        description={
          data?.email
            ? t("settings.communication.sendTo", { email: data.email })
            : undefined
        }
        note={
          readsSales ? undefined : t("settings.communication.noSalesAccess")
        }
      >
        {settings.isPending ? (
          <div
            role="status"
            aria-label={t("settings.communication.loading")}
            className="flex flex-col gap-3"
          >
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="h-5 w-1/2" />
            <Skeleton className="h-5 w-3/5" />
          </div>
        ) : settings.isError ? (
          <ErrorAlert
            error={settings.error}
            title={t("settings.communication.unavailable")}
            onRetry={() => void settings.refetch()}
            isRetrying={settings.isFetching}
          />
        ) : (
          NOTIFICATION_KEYS.map((key) => (
            <SettingsRow
              key={key}
              inline
              label={t(`settings.communication.${key}`)}
              description={t(`settings.communication.${key}Help`)}
            >
              {(control) => (
                <Switch
                  {...control}
                  checked={settings.data[key]}
                  onCheckedChange={(on) => toggle(key, on)}
                />
              )}
            </SettingsRow>
          ))
        )}
      </SettingsGroup>
    </>
  )
}

/**
 * Settings › Notifications: what reaches the signed-in person in the app
 * and by email. A server with the channels shows them; one without them
 * yet keeps the email switches.
 */
export function CommunicationSection() {
  const t = useT()
  return (
    <section
      className="flex min-w-0 flex-col gap-6"
      aria-labelledby="communication-heading"
    >
      <SectionHeader
        section="communication"
        id="communication-heading"
        title={t("settings.section.communication")}
      />
      <NotificationChannels fallback={<EmailOnlyNotifications />} />
    </section>
  )
}

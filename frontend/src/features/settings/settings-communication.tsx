import { InformationCircleIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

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

import { SectionHeader } from "./settings-chrome"
import { errorMessage } from "./settings-model"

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
 * Settings › Communication: which shop emails the signed-in person gets.
 * Each switch saves at once; the server sends them through the outbox only
 * to a verified email and only while the person can read sales documents.
 */
export function CommunicationSection() {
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

  const save = useMutation({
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
      queryClient.setQueryData(queryKey, saved)
      toast.success(t("settings.communication.saved"))
    },
    onError: (error, _next, context) => {
      if (context?.previous)
        queryClient.setQueryData(queryKey, context.previous)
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
    <section
      className="flex min-w-0 flex-col gap-6"
      aria-labelledby="communication-heading"
    >
      <SectionHeader
        section="communication"
        id="communication-heading"
        title={t("settings.section.communication")}
      />

      {data && !data.email_available ? (
        <Alert>
          <HugeiconsIcon icon={InformationCircleIcon} aria-hidden="true" />
          <AlertTitle>{t("settings.communication.noEmail")}</AlertTitle>
          <AlertDescription>
            {t("settings.communication.noEmailHelp")}
          </AlertDescription>
        </Alert>
      ) : null}

      <SettingsGroup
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
            retryLabel={t("settings.profile.retry")}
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
                  disabled={save.isPending}
                  onCheckedChange={(on) => toggle(key, on)}
                />
              )}
            </SettingsRow>
          ))
        )}
      </SettingsGroup>
    </section>
  )
}

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { ReactNode } from "react"

import { SettingsGroup, SettingsRow } from "@/components/settings-rows"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ApiRequestError } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import { useT, type MessageKey } from "@/lib/i18n/i18n"
import { toast } from "@/lib/toast"

import {
  fetchNotificationPreferences,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_EVENTS,
  saveNotificationPreferences,
  SETTINGS_DATA_KEYS,
  type NotificationChannel,
  type NotificationPreferences,
  type NotificationPreset,
} from "./settings-data-api"
import { errorMessage } from "./settings-model"
import { SettingsDataGate } from "./settings-states"
import { isNotYetAvailable, settingsDataRetry } from "./settings-states-model"

const PRESETS: readonly NotificationPreset[] = [
  "everything",
  "focused",
  "off",
  "custom",
]

const CHANNEL_PRESET = {
  in_app: "preset_in_app",
  email: "preset_email",
} as const satisfies Record<NotificationChannel, keyof NotificationPreferences>

/**
 * The in-app and email channels (owner decision, 12 Dec 2026: no phone
 * channel). Each channel has a preset; Custom opens the grid to pick each
 * update. A daily summary and quiet hours follow. Every change saves the
 * whole set at once with the version read; a change made elsewhere reloads
 * it and says so. A server without the route yet shows `fallback`.
 */
export function NotificationChannels({ fallback }: { fallback: ReactNode }) {
  const t = useT()
  const queryClient = useQueryClient()
  const prefs = useQuery({
    queryKey: SETTINGS_DATA_KEYS.notifications,
    queryFn: fetchNotificationPreferences,
    retry: settingsDataRetry,
  })
  const save = useMutation({
    scope: { id: "notification-channels" },
    mutationFn: (next: NotificationPreferences) => {
      const { version, ...body } = next
      return saveNotificationPreferences({
        ...body,
        expected_version: version,
        idempotency_key: newIdempotencyKey("notification-preferences"),
      })
    },
    onMutate: (next) => {
      const previous = queryClient.getQueryData<NotificationPreferences>(
        SETTINGS_DATA_KEYS.notifications
      )
      queryClient.setQueryData(SETTINGS_DATA_KEYS.notifications, next)
      return { previous }
    },
    onSuccess: (saved) =>
      queryClient.setQueryData(SETTINGS_DATA_KEYS.notifications, saved),
    onError: async (error, _next, context) => {
      if (context?.previous)
        queryClient.setQueryData(
          SETTINGS_DATA_KEYS.notifications,
          context.previous
        )
      if (error instanceof ApiRequestError && error.status === 409) {
        toast.error(t("settings.states.changedElsewhere"))
        await prefs.refetch()
        return
      }
      toast.error(errorMessage(error))
    },
  })

  if (prefs.error && isNotYetAvailable(prefs.error)) return <>{fallback}</>

  const data = prefs.data
  function change(patch: Partial<NotificationPreferences>) {
    if (!data || save.isPending) return
    save.mutate({ ...data, ...patch })
  }
  const custom =
    data?.preset_in_app === "custom" || data?.preset_email === "custom"
  const presetItems = PRESETS.map((value) => ({
    value,
    label: t(`settings.notify.preset.${value}` as MessageKey),
  }))

  return (
    <SettingsDataGate
      isPending={prefs.isPending}
      error={prefs.error}
      onRetry={() => void prefs.refetch()}
      isRetrying={prefs.isFetching}
    >
      {data ? (
        <>
          <SettingsGroup
            title={t("settings.notify.channels")}
            aria-busy={save.isPending || undefined}
          >
            {NOTIFICATION_CHANNELS.map((channel) => (
              <SettingsRow
                key={channel}
                control="compact"
                label={t(`settings.notify.channel.${channel}` as MessageKey)}
                description={t(
                  `settings.notify.channel.${channel}Hint` as MessageKey
                )}
              >
                {(control) => (
                  <Select
                    value={data[CHANNEL_PRESET[channel]]}
                    items={presetItems}
                    onValueChange={(next) =>
                      next &&
                      change({
                        [CHANNEL_PRESET[channel]]: next as NotificationPreset,
                      })
                    }
                  >
                    <SelectTrigger {...control} className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent align="end" alignItemWithTrigger={false}>
                      {presetItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </SettingsRow>
            ))}
          </SettingsGroup>

          {custom ? (
            <SettingsGroup title={t("settings.notify.custom")}>
              <div className="overflow-x-auto" data-flush>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("settings.notify.update")}</TableHead>
                      {NOTIFICATION_CHANNELS.map((channel) => (
                        <TableHead key={channel} className="w-24 text-center">
                          {t(
                            `settings.notify.channel.${channel}` as MessageKey
                          )}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {NOTIFICATION_EVENTS.map((event) => {
                      const label = t(
                        `settings.notify.event.${event}` as MessageKey
                      )
                      return (
                        <TableRow key={event}>
                          <TableCell className="whitespace-normal">
                            {label}
                          </TableCell>
                          {NOTIFICATION_CHANNELS.map((channel) => (
                            <TableCell key={channel} className="text-center">
                              <Checkbox
                                className="mx-auto"
                                checked={Boolean(data.events[event]?.[channel])}
                                disabled={
                                  data[CHANNEL_PRESET[channel]] !== "custom"
                                }
                                aria-label={t("settings.notify.cell", {
                                  event: label,
                                  channel: t(
                                    `settings.notify.channel.${channel}` as MessageKey
                                  ),
                                })}
                                onCheckedChange={(checked) =>
                                  change({
                                    events: {
                                      ...data.events,
                                      [event]: {
                                        ...data.events[event],
                                        [channel]: checked,
                                      },
                                    },
                                  })
                                }
                              />
                            </TableCell>
                          ))}
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>
            </SettingsGroup>
          ) : null}

          <SettingsGroup title={t("settings.notify.timing")}>
            <SettingsRow
              inline
              label={t("settings.notify.dailySummary")}
              description={t("settings.notify.dailySummaryHint")}
            >
              {(control) => (
                <Switch
                  {...control}
                  checked={data.daily_summary.enabled}
                  onCheckedChange={(enabled) =>
                    change({
                      daily_summary: { ...data.daily_summary, enabled },
                    })
                  }
                />
              )}
            </SettingsRow>
            {data.daily_summary.enabled ? (
              <SettingsRow
                control="compact"
                label={t("settings.notify.dailySummaryTime")}
              >
                {(control) => (
                  <Input
                    {...control}
                    type="time"
                    defaultValue={data.daily_summary.time}
                    onBlur={(event) => {
                      const time = event.currentTarget.value
                      if (time && time !== data.daily_summary.time)
                        change({
                          daily_summary: { ...data.daily_summary, time },
                        })
                    }}
                  />
                )}
              </SettingsRow>
            ) : null}
            <SettingsRow
              inline
              label={t("settings.notify.quietHours")}
              description={t("settings.notify.quietHoursHint")}
            >
              {(control) => (
                <Switch
                  {...control}
                  checked={data.quiet_hours.enabled}
                  onCheckedChange={(enabled) =>
                    change({ quiet_hours: { ...data.quiet_hours, enabled } })
                  }
                />
              )}
            </SettingsRow>
            {data.quiet_hours.enabled ? (
              <SettingsRow
                control="wide"
                label={t("settings.notify.quietFrom")}
              >
                {(control) => (
                  <div className="flex items-center gap-2">
                    <Input
                      {...control}
                      type="time"
                      defaultValue={data.quiet_hours.from}
                      onBlur={(event) => {
                        const from = event.currentTarget.value
                        if (from && from !== data.quiet_hours.from)
                          change({ quiet_hours: { ...data.quiet_hours, from } })
                      }}
                    />
                    <span className="text-sm text-muted-foreground">
                      {t("settings.notify.quietTo")}
                    </span>
                    <Input
                      type="time"
                      aria-label={t("settings.notify.quietTo")}
                      defaultValue={data.quiet_hours.to}
                      onBlur={(event) => {
                        const to = event.currentTarget.value
                        if (to && to !== data.quiet_hours.to)
                          change({ quiet_hours: { ...data.quiet_hours, to } })
                      }}
                    />
                  </div>
                )}
              </SettingsRow>
            ) : null}
          </SettingsGroup>
        </>
      ) : null}
    </SettingsDataGate>
  )
}

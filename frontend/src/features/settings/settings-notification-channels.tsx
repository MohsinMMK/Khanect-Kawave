import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState, type ReactNode } from "react"

import { AppSelect } from "@/components/app-select"
import { SettingsGroup, SettingsRow } from "@/components/settings-rows"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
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
import { useT, type MessageKey } from "@/lib/i18n/i18n"
import { toast } from "@/lib/toast"

import {
  fetchNotificationPreferences,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_EVENTS,
  saveNotificationPreferences,
  SETTINGS_DATA_KEYS,
  type NotificationChannel,
  type NotificationEvent,
  type NotificationPreferences,
  type NotificationPreset,
} from "./settings-data-api"
import { errorMessage } from "./settings-model"
import { SettingsDataGate } from "./settings-states"
import { isNotYetAvailable, settingsDataRetry } from "./settings-states-model"

const PRESETS: readonly NotificationPreset[] = [
  "everything",
  "focused",
  "none",
  "custom",
]

const CHANNEL_PRESET = {
  in_app: "preset_in_app",
  email: "preset_email",
} as const satisfies Record<NotificationChannel, keyof NotificationPreferences>

/**
 * The shown updates "Only what needs me" keeps on; the server's list
 * (`notification_preferences.rs` FOCUSED) also keeps `payment_received`,
 * which this grid does not show.
 */
const FOCUSED_EVENTS: ReadonlySet<NotificationEvent> =
  new Set<NotificationEvent>([
    "quote_decided",
    "invoice_overdue",
    "new_device_sign_in",
  ])

/** What a channel does for an update: the preset's answer, or the stored tick for Custom. */
function updateIsOn(
  preset: NotificationPreset,
  event: NotificationEvent,
  stored: boolean
) {
  if (preset === "everything") return true
  if (preset === "focused") return FOCUSED_EVENTS.has(event)
  if (preset === "none") return false
  return stored
}

/**
 * A time that saves when Enter is pressed or the field is left, and goes
 * back to the saved time when the change is refused.
 */
function TimeField({
  value,
  onCommit,
  ...props
}: {
  value: string
  /** Returns false when the change was not taken. */
  onCommit: (time: string) => boolean
  id?: string
  "aria-label"?: string
  "aria-labelledby"?: string
  "aria-describedby"?: string
}) {
  const [draft, setDraft] = useState(value)
  const [seen, setSeen] = useState(value)
  // A saved, reloaded or rolled-back time replaces what is shown.
  if (value !== seen) {
    setSeen(value)
    setDraft(value)
  }
  function commit() {
    if (!draft || draft === value) {
      setDraft(value)
      return
    }
    if (!onCommit(draft)) setDraft(value)
  }
  return (
    <Input
      {...props}
      type="time"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        // Leaving the field saves, so Enter and a click away share one path.
        if (event.key === "Enter") event.currentTarget.blur()
      }}
    />
  )
}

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
      })
    },
    onMutate: (next) => {
      const previous = queryClient.getQueryData<NotificationPreferences>(
        SETTINGS_DATA_KEYS.notifications
      )
      queryClient.setQueryData(SETTINGS_DATA_KEYS.notifications, next)
      return { previous }
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(SETTINGS_DATA_KEYS.notifications, saved)
      toast.success(t("settings.states.saved"))
    },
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
    if (!data || save.isPending) return false
    save.mutate({ ...data, ...patch })
    return true
  }
  const custom =
    data?.preset_in_app === "custom" || data?.preset_email === "custom"
  const bothCustom =
    data?.preset_in_app === "custom" && data?.preset_email === "custom"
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
                htmlFor={`notify-${channel}`}
                label={t(`settings.notify.channel.${channel}` as MessageKey)}
                description={t(
                  `settings.notify.channel.${channel}Hint` as MessageKey
                )}
              >
                {(control) => (
                  <AppSelect
                    id={control.id!}
                    aria-describedby={control["aria-describedby"]}
                    value={data[CHANNEL_PRESET[channel]]}
                    placeholder={t("settings.notify.channels")}
                    options={presetItems}
                    readOnly={save.isPending}
                    onChange={(next) =>
                      next &&
                      change({
                        [CHANNEL_PRESET[channel]]: next as NotificationPreset,
                      })
                    }
                  />
                )}
              </SettingsRow>
            ))}
          </SettingsGroup>

          {custom ? (
            <SettingsGroup
              title={t("settings.notify.custom")}
              aria-busy={save.isPending || undefined}
              description={
                bothCustom ? undefined : t("settings.notify.customHint")
              }
            >
              {/* The first column lines up with the rows of other groups. */}
              <div
                className="overflow-x-auto [&_tr>:first-child]:ps-4"
                data-flush
              >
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
                                checked={updateIsOn(
                                  data[CHANNEL_PRESET[channel]],
                                  event,
                                  Boolean(data.events[event]?.[channel])
                                )}
                                disabled={
                                  data[CHANNEL_PRESET[channel]] !== "custom"
                                }
                                readOnly={save.isPending}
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

          <SettingsGroup
            title={t("settings.notify.timing")}
            aria-busy={save.isPending || undefined}
          >
            <SettingsRow
              inline
              label={t("settings.notify.dailySummary")}
              description={t("settings.notify.dailySummaryHint")}
            >
              {(control) => (
                <Switch
                  {...control}
                  checked={data.daily_summary.enabled}
                  readOnly={save.isPending}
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
                  <TimeField
                    {...control}
                    value={data.daily_summary.time}
                    onCommit={(time) =>
                      change({
                        daily_summary: { ...data.daily_summary, time },
                      })
                    }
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
                  readOnly={save.isPending}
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
                    <TimeField
                      {...control}
                      value={data.quiet_hours.from}
                      onCommit={(from) =>
                        change({ quiet_hours: { ...data.quiet_hours, from } })
                      }
                    />
                    <span className="text-sm text-muted-foreground">
                      {t("settings.notify.quietTo")}
                    </span>
                    <TimeField
                      aria-label={t("settings.notify.quietTo")}
                      value={data.quiet_hours.to}
                      onCommit={(to) =>
                        change({ quiet_hours: { ...data.quiet_hours, to } })
                      }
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

import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useId, useState, type FormEvent } from "react"
import { toast } from "sonner"

import { ErrorAlert } from "@/components/query-state"
import {
  SettingsCharacterCount,
  SettingsGroup,
  SettingsList,
  SettingsListItem,
  SettingsRow,
} from "@/components/settings-rows"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { useLanguage, useT, type MessageKey } from "@/lib/i18n/i18n"
import { characterCount, formatSignedInAt } from "@/lib/profile-api"
import {
  fetchMySupportRequests,
  sendSupportRequest,
  SUPPORT_MESSAGE_MAX_CHARS,
  SUPPORT_TOPICS,
  supportQueryKeys,
  type SupportTopic,
} from "@/lib/support-api"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import { SectionHeader } from "./settings-chrome"

const TOPIC_LABELS: Record<SupportTopic, MessageKey> = {
  question: "settings.support.topic.question",
  problem: "settings.support.topic.problem",
  account: "settings.support.topic.account",
  idea: "settings.support.topic.idea",
}

/**
 * Settings › Help › Contact support: write to Khanect from inside the shop.
 * Khanect answers by email; the person's recent messages show below with
 * whether they were answered.
 */
export function SupportSection() {
  const t = useT()
  const language = useLanguage()
  const queryClient = useQueryClient()
  const id = useId().replace(/[^\w-]/g, "")
  const [topic, setTopic] = useState<SupportTopic>("question")
  const [message, setMessage] = useState("")
  const [attempted, setAttempted] = useState(false)
  const queryKey = supportQueryKeys.mine()
  const mine = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchMySupportRequests(signal),
    retry: false,
  })
  const send = useMutation({
    mutationFn: sendSupportRequest,
    onSuccess: () => {
      setMessage("")
      setAttempted(false)
      toast.success(t("settings.support.sent"))
      void queryClient.invalidateQueries({ queryKey })
    },
  })

  const length = characterCount(message.trim())
  const messageError = !attempted
    ? undefined
    : length === 0
      ? t("settings.support.messageRequired")
      : length > SUPPORT_MESSAGE_MAX_CHARS
        ? t("settings.support.messageTooLong")
        : undefined

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (send.isPending) return
    setAttempted(true)
    if (length === 0 || length > SUPPORT_MESSAGE_MAX_CHARS) {
      document.getElementById(`${id}-message`)?.focus()
      return
    }
    send.mutate({ topic, message: message.trim() })
  }

  return (
    <section
      className="flex min-w-0 flex-col gap-6"
      aria-labelledby="support-heading"
    >
      <SectionHeader
        section="support"
        id="support-heading"
        title={t("settings.section.support")}
      />
      <form
        noValidate
        aria-label={t("settings.support.form")}
        onSubmit={submit}
        className="flex min-w-0 flex-col gap-6"
      >
        <SettingsGroup
          hideTitle
          title={t("settings.support.form")}
          note={t("settings.support.byEmail")}
        >
          <SettingsRow
            label={t("settings.support.topic")}
            htmlFor={`${id}-topic`}
            control="compact"
          >
            <NativeSelect
              id={`${id}-topic`}
              value={topic}
              onChange={(event) => setTopic(event.target.value as SupportTopic)}
            >
              {SUPPORT_TOPICS.map((value) => (
                <NativeSelectOption key={value} value={value}>
                  {t(TOPIC_LABELS[value])}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </SettingsRow>
          <SettingsRow
            label={t("settings.support.message")}
            htmlFor={`${id}-message`}
            error={messageError}
            note={
              <SettingsCharacterCount
                count={length}
                limit={SUPPORT_MESSAGE_MAX_CHARS}
              />
            }
          >
            {(control) => (
              <Textarea
                {...control}
                dir="auto"
                rows={5}
                value={message}
                onChange={(event) => setMessage(event.target.value)}
              />
            )}
          </SettingsRow>
        </SettingsGroup>
        {send.isError ? (
          <ErrorAlert
            error={send.error}
            title={t("settings.support.notSent")}
          />
        ) : null}
        <div>
          <Button type="submit" disabled={send.isPending}>
            {send.isPending ? (
              <Spinner data-icon="inline-start" aria-hidden="true" />
            ) : null}
            {t("settings.support.send")}
          </Button>
        </div>
      </form>

      <SettingsGroup title={t("settings.support.yours")}>
        {mine.isPending ? (
          <div
            role="status"
            aria-label={t("settings.support.loading")}
            className="flex flex-col gap-3"
          >
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="h-5 w-1/2" />
          </div>
        ) : mine.isError ? (
          <ErrorAlert
            error={mine.error}
            title={t("settings.support.unavailable")}
            onRetry={() => void mine.refetch()}
            isRetrying={mine.isFetching}
            retryLabel={t("settings.support.retry")}
          />
        ) : mine.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("settings.support.none")}
          </p>
        ) : (
          <SettingsList aria-label={t("settings.support.yours")}>
            {mine.data.map((request) => (
              <SettingsListItem
                key={request.request_id}
                title={
                  <span className="line-clamp-2" dir="auto">
                    {request.message}
                  </span>
                }
                description={`${t(TOPIC_LABELS[request.topic])} · ${formatSignedInAt(request.created_at, language)}`}
                actions={
                  <Badge variant={request.done_at ? "secondary" : "outline"}>
                    {request.done_at
                      ? t("settings.support.answered")
                      : t("settings.support.open")}
                  </Badge>
                }
              />
            ))}
          </SettingsList>
        )}
      </SettingsGroup>
    </section>
  )
}

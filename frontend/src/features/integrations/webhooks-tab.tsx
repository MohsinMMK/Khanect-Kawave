import {
  Add01Icon,
  Cancel01Icon,
  PencilEdit02Icon,
  RefreshIcon,
  SentIcon,
  TaskDaily01Icon,
  ToggleOffIcon,
  ToggleOnIcon,
  WebhookIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useId, useRef, useState } from "react"

import { AppSelect } from "@/components/app-select"
import {
  SettingsList,
  SettingsListIcon,
  SettingsListItem,
} from "@/components/settings-rows"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { SettingsEmpty } from "@/features/settings/settings-states"
import { errorMessage } from "@/features/settings/settings-model"
import { useT, type Translate } from "@/lib/i18n/i18n"
import { toast } from "@/lib/toast"
import { useBusinessAction } from "@/lib/use-business-action"

import { DeliveriesSheet } from "./deliveries-sheet"
import {
  ChoiceList,
  KeepEarlier,
  NameField,
  RemoveDialog,
  RowMenu,
} from "./integration-parts"
import {
  createWebhook,
  newWebhookSecret,
  removeWebhook,
  testWebhook,
  turnWebhook,
  updateWebhook,
  type IntegrationsPage,
  type Proof,
  type Webhook,
} from "./integrations-api"
import {
  type ReceiverDraft,
  type ReceiverSignIn,
  emptyReceiver,
  eventLabel,
  hostOf,
  isWebAddress,
  listed,
  receiverComplete,
  receiverHeaders,
  shopMoment,
} from "./integrations-model"
import { StepSheet, type ShownOnce } from "./step-sheet"
import { useReload, useTurn, type OneSheet } from "./use-integrations"

export type WebhookTask = {
  webhook: Webhook | null
  to: "edit" | "secret" | "deliveries"
}

const MOST_HEADERS = 5

/** Where Kawave tells other applications what happened in the shop. */
export function WebhooksTab({
  page,
  sheet,
}: {
  page: IntegrationsPage
  sheet: OneSheet<WebhookTask>
}) {
  const t = useT()
  const reload = useReload()
  const pinned = useBusinessAction()
  const turn = useTurn(turnWebhook)
  const [removing, setRemoving] = useState<Webhook | null>(null)
  const { state } = sheet

  async function test(webhook: Webhook) {
    try {
      await pinned(() => testWebhook(webhook.endpoint_id))
      pinned(reload)
      sheet.show({ webhook, to: "deliveries" })
    } catch (error) {
      toast.error(t("settings.integrations.webhooks.testFailed"), {
        description: errorMessage(error),
      })
    }
  }

  return (
    <>
      {page.webhooks.length ? (
        <SettingsList aria-label={t("settings.integrations.tab.webhooks")}>
          {page.webhooks.map((webhook) => {
            const on = webhook.status === "on"
            return (
              <SettingsListItem
                key={webhook.endpoint_id}
                onActivate={() => sheet.show({ webhook, to: "deliveries" })}
                media={
                  <SettingsListIcon>
                    <HugeiconsIcon icon={WebhookIcon} />
                  </SettingsListIcon>
                }
                title={
                  <span className="flex min-w-0 items-center gap-2">
                    <span dir="auto" className="truncate">
                      {webhook.name}
                    </span>
                    <WebhookBadge webhook={webhook} />
                  </span>
                }
                description={
                  <WebhookFacts webhook={webhook} every={page.events.length} />
                }
                actions={
                  <RowMenu
                    name={webhook.name}
                    actions={[
                      {
                        label: t("settings.integrations.webhooks.deliveries"),
                        icon: TaskDaily01Icon,
                        onSelect: () =>
                          sheet.show({ webhook, to: "deliveries" }),
                      },
                      ...(on
                        ? [
                            {
                              label: t("settings.integrations.webhooks.test"),
                              icon: SentIcon,
                              onSelect: () => void test(webhook),
                            },
                          ]
                        : []),
                      {
                        label: t("settings.integrations.edit"),
                        icon: PencilEdit02Icon,
                        onSelect: () => sheet.show({ webhook, to: "edit" }),
                      },
                      {
                        label: t("settings.integrations.webhooks.new"),
                        icon: RefreshIcon,
                        onSelect: () => sheet.show({ webhook, to: "secret" }),
                      },
                      {
                        label: t(
                          on
                            ? "settings.integrations.turnOff"
                            : "settings.integrations.turnOn"
                        ),
                        icon: on ? ToggleOffIcon : ToggleOnIcon,
                        onSelect: () =>
                          void turn(webhook.endpoint_id, webhook.name, !on),
                      },
                    ]}
                    onRemove={() => setRemoving(webhook)}
                  />
                }
              />
            )
          })}
        </SettingsList>
      ) : (
        <SettingsEmpty>
          {t("settings.integrations.webhooks.empty")}
        </SettingsEmpty>
      )}
      {state ? (
        state.value.webhook && state.value.to === "deliveries" ? (
          <DeliveriesSheet
            key={state.session}
            open={state.open}
            webhook={state.value.webhook}
            sheet={sheet}
          />
        ) : state.value.webhook && state.value.to === "secret" ? (
          <SecretSheet
            key={state.session}
            open={state.open}
            webhook={state.value.webhook}
            sheet={sheet}
          />
        ) : (
          <WebhookSheet
            key={state.session}
            open={state.open}
            webhook={state.value.webhook}
            events={page.events.map((event) => event.name)}
            sheet={sheet}
          />
        )
      ) : null}
      {removing ? (
        <RemoveDialog
          name={removing.name}
          text={t("settings.integrations.webhooks.removeText")}
          run={() => removeWebhook(removing.endpoint_id)}
          onRemoved={reload}
          onClose={() => setRemoving(null)}
        />
      ) : null}
    </>
  )
}

function WebhookBadge({ webhook }: { webhook: Webhook }) {
  const t = useT()
  if (webhook.status === "stopped")
    return (
      <Badge variant="error">
        {t("settings.integrations.webhooks.stopped")}
      </Badge>
    )
  if (webhook.status === "off")
    return <Badge variant="outline">{t("settings.integrations.off")}</Badge>
  return webhook.failing_since ? (
    <Badge variant="warning">
      {t("settings.integrations.webhooks.failing")}
    </Badge>
  ) : null
}

function WebhookFacts({ webhook, every }: { webhook: Webhook; every: number }) {
  const t = useT()
  const events =
    webhook.events.length === every
      ? t("settings.integrations.webhooks.everything")
      : listed(
          webhook.events.map((event) => eventLabel(event, t)),
          t
        )
  const facts = [
    webhook.last_success_at
      ? t("settings.integrations.webhooks.lastSent", {
          date: shopMoment(webhook.last_success_at),
        })
      : t("settings.integrations.webhooks.neverSent"),
    webhook.app_name &&
      t("settings.integrations.webhooks.by", { name: webhook.app_name }),
    webhook.previous_ends_at &&
      t("settings.integrations.earlierUntil", {
        date: shopMoment(webhook.previous_ends_at),
      }),
  ]
  return (
    <>
      <bdi dir="ltr">{hostOf(webhook.url)}</bdi> · {events}
      <br />
      {facts.filter(Boolean).join(" · ")}
      {webhook.status === "stopped" ? (
        <>
          <br />
          {t(
            webhook.stopped_reason === "gone"
              ? "settings.integrations.webhooks.stoppedFor.gone"
              : "settings.integrations.webhooks.stoppedFor.failing"
          )}
        </>
      ) : null}
    </>
  )
}

function shownOf(secret: string, t: Translate): ShownOnce {
  return {
    items: [
      { label: t("settings.integrations.webhooks.secret"), value: secret },
    ],
    how: t("settings.integrations.webhooks.secretHow"),
  }
}

function WebhookSheet({
  open,
  webhook,
  events,
  sheet,
}: {
  open: boolean
  webhook: Webhook | null
  events: readonly string[]
  sheet: OneSheet<WebhookTask>
}) {
  const t = useT()
  const id = useId()
  const reload = useReload()
  const nameRef = useRef<HTMLInputElement>(null)
  const [initial] = useState(() => ({
    name: webhook?.name ?? "",
    url: webhook?.url ?? "",
    events: webhook?.events ?? [],
    receiver: emptyReceiver(webhook?.header_names.length ? "saved" : "none"),
  }))
  const [draft, setDraft] = useState(initial)
  const [attempted, setAttempted] = useState(false)
  const nameMissing = !draft.name.trim()
  const urlInvalid = !isWebAddress(draft.url)
  const eventsMissing = draft.events.length === 0
  const signInMissing = !receiverComplete(draft.receiver)
  const sameSignIn = draft.receiver.kind === initial.receiver.kind
  const headers =
    webhook && sameSignIn && draft.receiver.kind === "none"
      ? undefined
      : receiverHeaders(draft.receiver)
  // The same rule as the API: sending more, or somewhere else.
  const givesMore =
    !webhook ||
    draft.url.trim() !== webhook.url ||
    headers !== undefined ||
    draft.events.some((event) => !webhook.events.includes(event))
  const setEvents = (next: (now: readonly string[]) => string[]) =>
    setDraft((now) => ({ ...now, events: next(now.events) }))

  async function run(proof?: Proof): Promise<ShownOnce | null> {
    const input = {
      name: draft.name.trim(),
      url: draft.url.trim(),
      events: draft.events,
      ...(headers ? { headers } : {}),
    }
    if (webhook) {
      await updateWebhook(webhook.endpoint_id, input, proof)
      return null
    }
    return shownOf((await createWebhook(input, proof!)).secret, t)
  }

  return (
    <StepSheet
      open={open}
      onClose={sheet.close}
      onClosed={sheet.closed}
      title={t(
        webhook
          ? "settings.integrations.webhooks.editTitle"
          : "settings.integrations.webhooks.addTitle"
      )}
      submitLabel={t(
        webhook ? "settings.integrations.save" : "settings.integrations.add"
      )}
      dirty={JSON.stringify(draft) !== JSON.stringify(initial)}
      initialFocusRef={nameRef}
      check={() => {
        setAttempted(true)
        return !nameMissing && !urlInvalid && !eventsMissing && !signInMissing
      }}
      asksPassword={givesMore}
      run={run}
      onChanged={reload}
    >
      <NameField
        inputRef={nameRef}
        value={draft.name}
        missing={attempted && nameMissing}
        placeholder={t("settings.integrations.namePlaceholder")}
        onChange={(name) => setDraft((now) => ({ ...now, name }))}
      />
      <Field data-invalid={(attempted && urlInvalid) || undefined}>
        <FieldLabel htmlFor={`${id}-url`}>
          {t("settings.integrations.webhooks.url")}
        </FieldLabel>
        <Input
          id={`${id}-url`}
          type="url"
          dir="ltr"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://"
          value={draft.url}
          aria-invalid={(attempted && urlInvalid) || undefined}
          onChange={(event) =>
            setDraft((now) => ({ ...now, url: event.target.value }))
          }
        />
        {attempted && urlInvalid ? (
          <FieldError>
            {t("settings.integrations.webhooks.urlInvalid")}
          </FieldError>
        ) : null}
      </Field>
      <ChoiceList
        legend={t("settings.integrations.webhooks.events")}
        options={events.map((event) => ({
          value: event,
          label: eventLabel(event, t),
        }))}
        chosen={draft.events}
        all={{
          label: t("settings.integrations.webhooks.allEvents"),
          onToggle: (on) => setEvents(() => (on ? [...events] : [])),
        }}
        onToggle={(event, on) =>
          setEvents((now) =>
            events.filter((one) => (one === event ? on : now.includes(one)))
          )
        }
        error={
          attempted && eventsMissing
            ? t("settings.integrations.webhooks.eventsMissing")
            : undefined
        }
      />
      <ReceiverFields
        draft={draft.receiver}
        saved={webhook?.header_names ?? []}
        missing={attempted && signInMissing}
        onChange={(receiver) => setDraft((now) => ({ ...now, receiver }))}
      />
    </StepSheet>
  )
}

/** What the receiving address asks for, besides Kawave's own signature. */
function ReceiverFields({
  draft,
  saved,
  missing,
  onChange,
}: {
  draft: ReceiverDraft
  saved: readonly string[]
  missing: boolean
  onChange: (draft: ReceiverDraft) => void
}) {
  const t = useT()
  const id = useId()
  const kinds: ReceiverSignIn[] = [
    ...(saved.length ? (["saved"] as const) : []),
    "none",
    "token",
    "password",
    "headers",
  ]
  const set = (change: Partial<ReceiverDraft>) =>
    onChange({ ...draft, ...change })
  const setHeader = (
    index: number,
    change: { name?: string; value?: string }
  ) =>
    set({
      headers: draft.headers.map((header, at) =>
        at === index ? { ...header, ...change } : header
      ),
    })
  const text = (
    label: string,
    value: string,
    onText: (value: string) => void,
    secret = false
  ) => (
    <Field key={label}>
      <FieldLabel htmlFor={`${id}-${label}`}>{label}</FieldLabel>
      <Input
        id={`${id}-${label}`}
        type={secret ? "password" : "text"}
        // The receiver's, not the person's: no manager may fill or save it.
        autoComplete="off"
        data-1p-ignore=""
        data-lpignore="true"
        spellCheck={false}
        autoCapitalize="none"
        dir="ltr"
        value={value}
        onChange={(event) => onText(event.target.value)}
      />
    </Field>
  )
  return (
    <>
      <Field>
        <FieldLabel htmlFor={`${id}-kind`}>
          {t("settings.integrations.webhooks.signIn")}
        </FieldLabel>
        <AppSelect
          id={`${id}-kind`}
          value={draft.kind}
          placeholder={t("settings.integrations.webhooks.signIn")}
          options={kinds.map((kind) => ({
            value: kind,
            label: t(`settings.integrations.webhooks.signIn.${kind}`),
          }))}
          onChange={(kind) => set({ kind: kind as ReceiverSignIn })}
        />
        {draft.kind === "saved" ? (
          <FieldDescription dir="ltr">{saved.join(", ")}</FieldDescription>
        ) : null}
      </Field>
      {draft.kind === "token"
        ? text(
            t("settings.integrations.webhooks.token"),
            draft.token,
            (token) => set({ token }),
            true
          )
        : null}
      {draft.kind === "password" ? (
        <>
          {text(
            t("settings.integrations.webhooks.username"),
            draft.username,
            (username) => set({ username })
          )}
          {text(
            t("settings.integrations.webhooks.receiverPassword"),
            draft.password,
            (password) => set({ password }),
            true
          )}
        </>
      ) : null}
      {draft.kind === "headers" ? (
        <div className="flex flex-col gap-3">
          {draft.headers.map((header, index) => (
            <div key={index} className="flex items-center gap-2">
              <Input
                dir="ltr"
                autoComplete="off"
                spellCheck={false}
                value={header.name}
                placeholder={t("settings.integrations.webhooks.headerName")}
                aria-label={`${t("settings.integrations.webhooks.headerName")} ${index + 1}`}
                onChange={(event) =>
                  setHeader(index, { name: event.target.value })
                }
              />
              <Input
                dir="ltr"
                type="password"
                autoComplete="off"
                data-1p-ignore=""
                data-lpignore="true"
                value={header.value}
                placeholder={t("settings.integrations.webhooks.headerValue")}
                aria-label={`${t("settings.integrations.webhooks.headerValue")} ${index + 1}`}
                onChange={(event) =>
                  setHeader(index, { value: event.target.value })
                }
              />
              {draft.headers.length > 1 ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t("settings.integrations.webhooks.removeHeader", {
                    number: index + 1,
                  })}
                  onClick={() =>
                    set({
                      headers: draft.headers.filter((_, at) => at !== index),
                    })
                  }
                >
                  <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
                </Button>
              ) : null}
            </div>
          ))}
          {draft.headers.length < MOST_HEADERS ? (
            <Button
              type="button"
              variant="outline"
              className="self-start"
              onClick={() =>
                set({ headers: [...draft.headers, { name: "", value: "" }] })
              }
            >
              <HugeiconsIcon
                icon={Add01Icon}
                data-icon="inline-start"
                aria-hidden="true"
              />
              {t("settings.integrations.webhooks.addHeader")}
            </Button>
          ) : null}
        </div>
      ) : null}
      {missing ? (
        <FieldError>
          {t("settings.integrations.webhooks.signInMissing")}
        </FieldError>
      ) : null}
    </>
  )
}

function SecretSheet({
  open,
  webhook,
  sheet,
}: {
  open: boolean
  webhook: Webhook
  sheet: OneSheet<WebhookTask>
}) {
  const t = useT()
  const reload = useReload()
  const [keep, setKeep] = useState(true)
  return (
    <StepSheet
      open={open}
      onClose={sheet.close}
      onClosed={sheet.closed}
      title={t("settings.integrations.webhooks.newTitle", {
        name: webhook.name,
      })}
      submitLabel={t("settings.integrations.webhooks.new")}
      asksPassword
      run={async (proof) =>
        shownOf(
          (await newWebhookSecret(webhook.endpoint_id, keep, proof!)).secret,
          t
        )
      }
      onChanged={reload}
    >
      <KeepEarlier checked={keep} onChange={setKeep} />
      {keep ? null : (
        <FieldDescription>
          {t("settings.integrations.webhooks.newText")}
        </FieldDescription>
      )}
    </StepSheet>
  )
}

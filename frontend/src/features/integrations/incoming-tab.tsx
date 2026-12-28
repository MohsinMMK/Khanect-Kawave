import {
  InboxDownloadIcon,
  PencilEdit02Icon,
  RefreshIcon,
  TaskDaily01Icon,
  ToggleOffIcon,
  ToggleOnIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"
import { useId, useRef, useState } from "react"

import { AppSelect } from "@/components/app-select"
import { FormSheet } from "@/components/form-sheet"
import {
  SettingsList,
  SettingsListIcon,
  SettingsListItem,
} from "@/components/settings-rows"
import { Badge } from "@/components/ui/badge"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  SettingsDataGate,
  SettingsEmpty,
} from "@/features/settings/settings-states"
import { useT, type Translate } from "@/lib/i18n/i18n"

import {
  MessageBody,
  NameField,
  RemoveDialog,
  RowMenu,
} from "./integration-parts"
import {
  createIncoming,
  incomingEventQuery,
  incomingEventsQuery,
  newIncomingAddress,
  removeIncoming,
  turnIncoming,
  updateIncoming,
  type IncomingHook,
  type Proof,
} from "./integrations-api"
import {
  SENDER_IDS,
  type SenderId,
  believesOther,
  incomingDraft,
  incomingInput,
  refusalLabel,
  senderLabel,
  senderOf,
  shopMoment,
  typesHeader,
} from "./integrations-model"
import { MessageList } from "./message-list"
import { StepSheet, type ShownOnce } from "./step-sheet"
import { useReload, useTurn, type OneSheet } from "./use-integrations"

export type IncomingTask = {
  hook: IncomingHook | null
  to: "edit" | "address" | "received"
}

/** Where other applications tell the shop what happened on their side. */
export function IncomingTab({
  hooks,
  sheet,
}: {
  hooks: readonly IncomingHook[]
  sheet: OneSheet<IncomingTask>
}) {
  const t = useT()
  const reload = useReload()
  const turn = useTurn(turnIncoming)
  const [removing, setRemoving] = useState<IncomingHook | null>(null)
  const { state } = sheet
  return (
    <>
      {hooks.length ? (
        <SettingsList aria-label={t("settings.integrations.tab.incoming")}>
          {hooks.map((hook) => {
            const on = hook.status === "on"
            return (
              <SettingsListItem
                key={hook.hook_id}
                onActivate={() => sheet.show({ hook, to: "received" })}
                media={
                  <SettingsListIcon>
                    <HugeiconsIcon icon={InboxDownloadIcon} />
                  </SettingsListIcon>
                }
                title={
                  <span className="flex min-w-0 items-center gap-2">
                    <span dir="auto" className="truncate">
                      {hook.name}
                    </span>
                    {on ? null : (
                      <Badge variant="outline">
                        {t("settings.integrations.off")}
                      </Badge>
                    )}
                    {hook.ready ? null : (
                      <Badge variant="warning">
                        {t("settings.integrations.incoming.needsSecret")}
                      </Badge>
                    )}
                  </span>
                }
                description={<IncomingFacts hook={hook} />}
                actions={
                  <RowMenu
                    name={hook.name}
                    actions={[
                      {
                        label: t("settings.integrations.incoming.received"),
                        icon: TaskDaily01Icon,
                        onSelect: () => sheet.show({ hook, to: "received" }),
                      },
                      {
                        label: t("settings.integrations.edit"),
                        icon: PencilEdit02Icon,
                        onSelect: () => sheet.show({ hook, to: "edit" }),
                      },
                      {
                        label: t("settings.integrations.incoming.new"),
                        icon: RefreshIcon,
                        onSelect: () => sheet.show({ hook, to: "address" }),
                      },
                      {
                        label: t(
                          on
                            ? "settings.integrations.turnOff"
                            : "settings.integrations.turnOn"
                        ),
                        icon: on ? ToggleOffIcon : ToggleOnIcon,
                        onSelect: () => void turn(hook.hook_id, hook.name, !on),
                      },
                    ]}
                    onRemove={() => setRemoving(hook)}
                  />
                }
              />
            )
          })}
        </SettingsList>
      ) : (
        <SettingsEmpty>
          {t("settings.integrations.incoming.empty")}
        </SettingsEmpty>
      )}
      {state ? (
        state.value.hook && state.value.to === "received" ? (
          <ReceivedSheet
            key={state.session}
            open={state.open}
            hook={state.value.hook}
            sheet={sheet}
          />
        ) : state.value.hook && state.value.to === "address" ? (
          <AddressSheet
            key={state.session}
            open={state.open}
            hook={state.value.hook}
            sheet={sheet}
          />
        ) : (
          <IncomingSheet
            key={state.session}
            open={state.open}
            hook={state.value.hook}
            sheet={sheet}
          />
        )
      ) : null}
      {removing ? (
        <RemoveDialog
          name={removing.name}
          text={t("settings.integrations.incoming.removeText")}
          run={() => removeIncoming(removing.hook_id)}
          onRemoved={reload}
          onClose={() => setRemoving(null)}
        />
      ) : null}
    </>
  )
}

function IncomingFacts({ hook }: { hook: IncomingHook }) {
  const t = useT()
  return (
    <>
      {senderLabel(senderOf(hook), t)} ·{" "}
      {t("settings.integrations.lastFour", { last4: hook.address_last4 })}
      <br />
      {hook.last_received_at
        ? t("settings.integrations.incoming.lastReceived", {
            date: shopMoment(hook.last_received_at),
          })
        : t("settings.integrations.incoming.neverReceived")}
      {hook.refused_count > 0 ? (
        <>
          <br />
          {t("settings.integrations.incoming.refused", {
            count: hook.refused_count,
            date: shopMoment(hook.last_refused_at),
            reason: refusalLabel(hook.last_refused_for, t),
          })}
        </>
      ) : null}
    </>
  )
}

function shownOf(
  { incoming, address }: { incoming: IncomingHook; address: string },
  t: Translate
): ShownOnce {
  return {
    items: [
      { label: t("settings.integrations.incoming.address"), value: address },
    ],
    how: t(
      incoming.ready
        ? "settings.integrations.incoming.pasteNow"
        : "settings.integrations.incoming.pasteThenSecret"
    ),
  }
}

function IncomingSheet({
  open,
  hook,
  sheet,
}: {
  open: boolean
  hook: IncomingHook | null
  sheet: OneSheet<IncomingTask>
}) {
  const t = useT()
  const id = useId()
  const reload = useReload()
  const nameRef = useRef<HTMLInputElement>(null)
  const secretRef = useRef<HTMLInputElement>(null)
  const [initial] = useState(() => incomingDraft(hook))
  const [draft, setDraft] = useState(initial)
  const [attempted, setAttempted] = useState(false)
  const set = (change: Partial<typeof draft>) =>
    setDraft((now) => ({ ...now, ...change }))
  const nameMissing = !draft.name.trim()
  const headerMissing = typesHeader(draft.sender) && !draft.header.trim()
  const input = incomingInput(draft)
  const keepsSecret = Boolean(
    hook?.ready && input.check.kind === hook.check_kind
  )
  const secretLabel = t(
    draft.sender === "key"
      ? "settings.integrations.incoming.key"
      : "settings.integrations.incoming.secret"
  )

  async function run(proof?: Proof): Promise<ShownOnce | null> {
    if (hook) {
      await updateIncoming(hook.hook_id, input, proof)
      return null
    }
    return shownOf(await createIncoming(input, proof!), t)
  }

  return (
    <StepSheet
      open={open}
      onClose={sheet.close}
      onClosed={sheet.closed}
      title={t(
        hook
          ? "settings.integrations.incoming.editTitle"
          : "settings.integrations.incoming.addTitle"
      )}
      submitLabel={t(
        hook ? "settings.integrations.save" : "settings.integrations.add"
      )}
      dirty={JSON.stringify(draft) !== JSON.stringify(initial)}
      initialFocusRef={hook && !hook.ready ? secretRef : nameRef}
      check={() => {
        setAttempted(true)
        return !nameMissing && !headerMissing
      }}
      asksPassword={!hook || believesOther(hook, input)}
      run={run}
      onChanged={reload}
    >
      <NameField
        inputRef={nameRef}
        value={draft.name}
        missing={attempted && nameMissing}
        placeholder={t("settings.integrations.incoming.namePlaceholder")}
        onChange={(name) => set({ name })}
      />
      <Field>
        <FieldLabel htmlFor={`${id}-sender`}>
          {t("settings.integrations.incoming.sender")}
        </FieldLabel>
        <AppSelect
          id={`${id}-sender`}
          value={draft.sender}
          placeholder={t("settings.integrations.incoming.sender")}
          options={SENDER_IDS.map((value) => ({
            value,
            label: senderLabel(value, t),
          }))}
          onChange={(sender) => set({ sender: sender as SenderId })}
        />
        {draft.sender === "address" ? (
          <FieldDescription>
            {t("settings.integrations.incoming.addressWarning")}
          </FieldDescription>
        ) : null}
      </Field>
      {typesHeader(draft.sender) ? (
        <Field data-invalid={(attempted && headerMissing) || undefined}>
          <FieldLabel htmlFor={`${id}-header`}>
            {t("settings.integrations.incoming.header")}
          </FieldLabel>
          <Input
            id={`${id}-header`}
            dir="ltr"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder={
              draft.sender === "key" ? "authorization" : "x-signature"
            }
            value={draft.header}
            aria-invalid={(attempted && headerMissing) || undefined}
            onChange={(event) => set({ header: event.target.value })}
          />
          {attempted && headerMissing ? (
            <FieldError>
              {t("settings.integrations.incoming.headerMissing")}
            </FieldError>
          ) : null}
        </Field>
      ) : null}
      {draft.sender === "signed" ? (
        <Field>
          <FieldLabel htmlFor={`${id}-encoding`}>
            {t("settings.integrations.incoming.encoding")}
          </FieldLabel>
          <AppSelect
            id={`${id}-encoding`}
            value={draft.encoding}
            placeholder={t("settings.integrations.incoming.encoding")}
            options={(["hex", "base64"] as const).map((value) => ({
              value,
              label: t(`settings.integrations.incoming.encoding.${value}`),
            }))}
            onChange={(encoding) =>
              set({ encoding: encoding as "hex" | "base64" })
            }
          />
        </Field>
      ) : null}
      {draft.sender === "address" ? null : (
        <Field>
          <FieldLabel htmlFor={`${id}-secret`}>{secretLabel}</FieldLabel>
          <Input
            ref={secretRef}
            id={`${id}-secret`}
            type="password"
            // The sender's, not the person's: no manager may fill or save it.
            autoComplete="off"
            data-1p-ignore=""
            data-lpignore="true"
            spellCheck={false}
            autoCapitalize="none"
            dir="ltr"
            value={draft.secret}
            aria-describedby={`${id}-secret-hint`}
            onChange={(event) => set({ secret: event.target.value })}
          />
          <FieldDescription id={`${id}-secret-hint`}>
            {t(
              keepsSecret
                ? "settings.integrations.incoming.secretSaved"
                : "settings.integrations.incoming.secretLater"
            )}
          </FieldDescription>
        </Field>
      )}
    </StepSheet>
  )
}

function AddressSheet({
  open,
  hook,
  sheet,
}: {
  open: boolean
  hook: IncomingHook
  sheet: OneSheet<IncomingTask>
}) {
  const t = useT()
  const reload = useReload()
  return (
    <StepSheet
      open={open}
      onClose={sheet.close}
      onClosed={sheet.closed}
      title={t("settings.integrations.incoming.newTitle", { name: hook.name })}
      submitLabel={t("settings.integrations.incoming.new")}
      asksPassword
      run={async (proof) =>
        shownOf(await newIncomingAddress(hook.hook_id, proof!), t)
      }
      onChanged={reload}
    >
      <FieldDescription>
        {t("settings.integrations.incoming.newText")}
      </FieldDescription>
    </StepSheet>
  )
}

function ReceivedSheet({
  open,
  hook,
  sheet,
}: {
  open: boolean
  hook: IncomingHook
  sheet: OneSheet<IncomingTask>
}) {
  const t = useT()
  const events = useQuery({
    ...incomingEventsQuery(hook.hook_id),
    enabled: open,
  })
  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) sheet.close()
      }}
      onCloseComplete={sheet.closed}
      title={t("settings.integrations.incoming.receivedFrom", {
        name: hook.name,
      })}
      size="lg"
      footer={null}
    >
      <SettingsDataGate
        isPending={events.isPending}
        error={events.error}
        onRetry={() => void events.refetch()}
        isRetrying={events.isFetching}
      >
        {events.data?.length ? (
          <MessageList
            label={t("settings.integrations.incoming.received")}
            rows={events.data.map((event) => ({
              id: event.id,
              title: event.type ? (
                <bdi dir="ltr">{event.type}</bdi>
              ) : (
                t("settings.integrations.incoming.message")
              ),
              description: shopMoment(event.received_at),
              details: () => <ReceivedBody eventId={event.id} />,
            }))}
          />
        ) : (
          <SettingsEmpty>
            {t("settings.integrations.incoming.receivedEmpty")}
          </SettingsEmpty>
        )}
      </SettingsDataGate>
    </FormSheet>
  )
}

function ReceivedBody({ eventId }: { eventId: string }) {
  const t = useT()
  const event = useQuery(incomingEventQuery(eventId))
  return (
    <SettingsDataGate
      isPending={event.isPending}
      error={event.error}
      onRetry={() => void event.refetch()}
      isRetrying={event.isFetching}
      rows={1}
    >
      <div className="pt-2">
        <MessageBody
          title={t("settings.integrations.incoming.message")}
          body={event.data?.body}
        />
      </div>
    </SettingsDataGate>
  )
}

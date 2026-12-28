import {
  ApiIcon,
  Copy01Icon,
  Key01Icon,
  PencilEdit02Icon,
  RefreshIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useId, useRef, useState } from "react"

import { AppSelect } from "@/components/app-select"
import {
  SettingsGroup,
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
import { Textarea } from "@/components/ui/textarea"
import { SettingsEmpty } from "@/features/settings/settings-states"
import { useT } from "@/lib/i18n/i18n"

import {
  ChoiceList,
  CopyField,
  CopyRow,
  KeepEarlier,
  NameField,
  RemoveDialog,
  RowMenu,
} from "./integration-parts"
import {
  createApp,
  newAppSecret,
  removeApp,
  updateApp,
  type AppKind,
  type IntegrationApp,
  type Proof,
} from "./integrations-api"
import {
  SCOPES,
  isWebAddress,
  linesOf,
  scopeLabel,
  scopeSummary,
  shopDay,
  shopMoment,
  toggleScope,
} from "./integrations-model"
import { StepSheet, type ShownOnce } from "./step-sheet"
import { useCopy } from "./use-copy"
import { useReload, type OneSheet } from "./use-integrations"

/** What the tab's sheet is doing: `null` adds one. */
export type AppTask = { app: IntegrationApp | null; to: "edit" | "secret" }

/** Which words go with a key, and which with a client ID and secret. */
const WORDS = {
  key: "settings.integrations.keys",
  client: "settings.integrations.apps",
} as const

/**
 * API keys, and apps with a client ID and secret: the same list, sheet and
 * rules, with the addresses each kind of app asks for.
 */
export function AppsTab({
  kind,
  apps,
  apiUrl,
  sheet,
}: {
  kind: AppKind
  apps: readonly IntegrationApp[]
  apiUrl: string
  sheet: OneSheet<AppTask>
}) {
  const t = useT()
  const copy = useCopy()
  const reload = useReload()
  const [removing, setRemoving] = useState<IntegrationApp | null>(null)
  const words = WORDS[kind]
  const shown = apps.filter((app) => app.kind === kind)
  const origin = apiUrl.replace(/\/api\/v1$/, "")
  const { state } = sheet

  return (
    <div className="flex flex-col gap-6">
      {shown.length ? (
        <SettingsList aria-label={t(tabTitle(kind))}>
          {shown.map((app) => (
            <SettingsListItem
              key={app.app_id}
              media={
                <SettingsListIcon>
                  <HugeiconsIcon icon={kind === "key" ? Key01Icon : ApiIcon} />
                </SettingsListIcon>
              }
              title={
                <span className="flex min-w-0 items-center gap-2">
                  <span dir="auto" className="truncate">
                    {app.name}
                  </span>
                  <EndBadge app={app} />
                </span>
              }
              description={
                <>
                  {scopeSummary(app.scopes, t)}
                  <br />
                  <AppFacts app={app} />
                </>
              }
              actions={
                <RowMenu
                  name={app.name}
                  actions={[
                    {
                      label: t("settings.integrations.edit"),
                      icon: PencilEdit02Icon,
                      onSelect: () => sheet.show({ app, to: "edit" }),
                    },
                    ...(kind === "client"
                      ? [
                          {
                            label: t("settings.integrations.apps.copyId"),
                            icon: Copy01Icon,
                            onSelect: () => void copy(app.app_id),
                          },
                        ]
                      : []),
                    {
                      label: t(`${words}.new`),
                      icon: RefreshIcon,
                      onSelect: () => sheet.show({ app, to: "secret" }),
                    },
                  ]}
                  onRemove={() => setRemoving(app)}
                />
              }
            />
          ))}
        </SettingsList>
      ) : (
        <SettingsEmpty>{t(`${words}.empty`)}</SettingsEmpty>
      )}
      <SettingsGroup title={t("settings.integrations.addresses")}>
        {kind === "client" ? (
          <>
            <CopyRow
              label={t("settings.integrations.signInUrl")}
              value={`${origin}/connect`}
            />
            <CopyRow
              label={t("settings.integrations.tokenUrl")}
              value={`${origin}/api/oauth/token`}
            />
          </>
        ) : null}
        <CopyRow label={t("settings.integrations.apiUrl")} value={apiUrl} />
        <CopyRow
          label={t("settings.integrations.openApi")}
          value={`${apiUrl}/openapi.json`}
        />
        <CopyRow
          label={t("settings.integrations.mcpUrl")}
          value={`${origin}/api/mcp`}
        />
      </SettingsGroup>
      {state ? (
        state.value.to === "secret" && state.value.app ? (
          <SecretSheet
            key={state.session}
            open={state.open}
            app={state.value.app}
            sheet={sheet}
          />
        ) : (
          <AppSheet
            key={state.session}
            open={state.open}
            kind={kind}
            app={state.value.app}
            sheet={sheet}
          />
        )
      ) : null}
      {removing ? (
        <RemoveDialog
          name={removing.name}
          text={t(`${words}.removeText`)}
          run={() => removeApp(removing.app_id)}
          onRemoved={reload}
          onClose={() => setRemoving(null)}
        />
      ) : null}
    </div>
  )
}

const tabTitle = (kind: AppKind) =>
  kind === "key"
    ? ("settings.integrations.tab.keys" as const)
    : ("settings.integrations.tab.apps" as const)

const hasEnded = (app: IntegrationApp) =>
  app.expires_at !== null && Date.parse(app.expires_at) <= Date.now()

function EndBadge({ app }: { app: IntegrationApp }) {
  const t = useT()
  return hasEnded(app) ? (
    <Badge variant="error">{t("settings.integrations.keys.ended")}</Badge>
  ) : null
}

function AppFacts({ app }: { app: IntegrationApp }) {
  const t = useT()
  const facts = [
    app.last4 && t("settings.integrations.lastFour", { last4: app.last4 }),
    app.last_used_at
      ? t("settings.integrations.lastUsed", {
          date: shopMoment(app.last_used_at),
        })
      : t("settings.integrations.neverUsed"),
    app.expires_at &&
      !hasEnded(app) &&
      t("settings.integrations.keys.endsOn", {
        date: shopDay(app.expires_at),
      }),
    app.previous_ends_at &&
      t("settings.integrations.earlierUntil", {
        date: shopMoment(app.previous_ends_at),
      }),
  ]
  return facts.filter(Boolean).join(" · ")
}

const ENDS = ["never", "30", "90", "365"] as const

function AppSheet({
  open,
  kind,
  app,
  sheet,
}: {
  open: boolean
  kind: AppKind
  app: IntegrationApp | null
  sheet: OneSheet<AppTask>
}) {
  const t = useT()
  const id = useId()
  const reload = useReload()
  const nameRef = useRef<HTMLInputElement>(null)
  const [initial] = useState(() => ({
    name: app?.name ?? "",
    scopes: app?.scopes ?? [],
    returns: app?.redirect_uris.join("\n") ?? "",
    ends: "never" as string,
  }))
  const [draft, setDraft] = useState(initial)
  const [attempted, setAttempted] = useState(false)
  const words = WORDS[kind]
  const returns = linesOf(draft.returns)
  const nameMissing = !draft.name.trim()
  const scopesMissing = draft.scopes.length === 0
  const returnsInvalid = !returns.every(isWebAddress)
  // The same rule as the API: more access, or a new place to return to.
  const givesMore =
    !app ||
    draft.scopes.some((scope) => !app.scopes.includes(scope)) ||
    returns.some((address) => !app.redirect_uris.includes(address))

  async function run(proof?: Proof): Promise<ShownOnce | null> {
    const input = {
      name: draft.name.trim(),
      scopes: draft.scopes,
      redirect_uris: returns,
    }
    if (app) {
      await updateApp(app.app_id, input, proof)
      return null
    }
    const made = await createApp(
      {
        ...input,
        kind,
        expires_in_days: draft.ends === "never" ? null : Number(draft.ends),
      },
      proof!
    )
    return shownOf(made, t)
  }

  return (
    <StepSheet
      open={open}
      onClose={sheet.close}
      onClosed={sheet.closed}
      title={t(app ? `${words}.editTitle` : `${words}.addTitle`)}
      submitLabel={
        app
          ? t("settings.integrations.save")
          : kind === "key"
            ? t("settings.integrations.keys.add")
            : t("settings.integrations.add")
      }
      dirty={JSON.stringify(draft) !== JSON.stringify(initial)}
      initialFocusRef={nameRef}
      check={() => {
        setAttempted(true)
        return !nameMissing && !scopesMissing && !returnsInvalid
      }}
      asksPassword={givesMore}
      run={run}
      onChanged={reload}
    >
      {app && kind === "client" ? (
        <CopyField
          label={t("settings.integrations.apps.clientId")}
          value={app.app_id}
        />
      ) : null}
      <NameField
        inputRef={nameRef}
        value={draft.name}
        missing={attempted && nameMissing}
        placeholder={t("settings.integrations.namePlaceholder")}
        onChange={(name) => setDraft((now) => ({ ...now, name }))}
      />
      <ChoiceList
        legend={t("settings.integrations.access")}
        options={SCOPES.map((scope) => ({
          value: scope,
          label: scopeLabel(scope, t),
        }))}
        chosen={draft.scopes}
        onToggle={(scope, on) =>
          setDraft((now) => ({
            ...now,
            scopes: toggleScope(now.scopes, scope, on),
          }))
        }
        error={
          attempted && scopesMissing
            ? t("settings.integrations.accessMissing")
            : undefined
        }
      />
      {kind === "client" ? (
        <Field data-invalid={(attempted && returnsInvalid) || undefined}>
          <FieldLabel htmlFor={`${id}-returns`}>
            {t("settings.integrations.apps.returns")}
          </FieldLabel>
          <Textarea
            id={`${id}-returns`}
            dir="ltr"
            rows={2}
            spellCheck={false}
            autoCapitalize="none"
            value={draft.returns}
            aria-invalid={(attempted && returnsInvalid) || undefined}
            aria-describedby={`${id}-returns-hint`}
            onChange={(event) =>
              setDraft((now) => ({ ...now, returns: event.target.value }))
            }
          />
          <FieldDescription id={`${id}-returns-hint`}>
            {t("settings.integrations.apps.returnsHint")}
          </FieldDescription>
          {attempted && returnsInvalid ? (
            <FieldError>
              {t("settings.integrations.apps.returnsInvalid")}
            </FieldError>
          ) : null}
        </Field>
      ) : app ? null : (
        <Field>
          <FieldLabel htmlFor={`${id}-ends`}>
            {t("settings.integrations.keys.ends")}
          </FieldLabel>
          <AppSelect
            id={`${id}-ends`}
            value={draft.ends}
            placeholder={t("settings.integrations.keys.ends")}
            options={ENDS.map((value) => ({
              value,
              label: t(`settings.integrations.keys.ends.${value}`),
            }))}
            onChange={(ends) => setDraft((now) => ({ ...now, ends }))}
          />
        </Field>
      )}
    </StepSheet>
  )
}

function shownOf(
  { app, secret }: { app: IntegrationApp; secret: string },
  t: ReturnType<typeof useT>
): ShownOnce {
  return app.kind === "key"
    ? {
        items: [{ label: t("settings.integrations.keys.key"), value: secret }],
        how: t("settings.integrations.keys.how"),
      }
    : {
        items: [
          {
            label: t("settings.integrations.apps.clientId"),
            value: app.app_id,
          },
          {
            label: t("settings.integrations.apps.clientSecret"),
            value: secret,
          },
        ],
      }
}

function SecretSheet({
  open,
  app,
  sheet,
}: {
  open: boolean
  app: IntegrationApp
  sheet: OneSheet<AppTask>
}) {
  const t = useT()
  const reload = useReload()
  const [keep, setKeep] = useState(true)
  const words = WORDS[app.kind]
  return (
    <StepSheet
      open={open}
      onClose={sheet.close}
      onClosed={sheet.closed}
      title={t(`${words}.newTitle`, { name: app.name })}
      submitLabel={t(`${words}.new`)}
      asksPassword
      run={async (proof) =>
        shownOf(await newAppSecret(app.app_id, keep, proof!), t)
      }
      onChanged={reload}
    >
      <KeepEarlier checked={keep} onChange={setKeep} />
      {keep ? null : (
        <FieldDescription>{t(`${words}.newText`)}</FieldDescription>
      )}
    </StepSheet>
  )
}

import { useId, type CSSProperties } from "react"
import { Tick02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { ChoiceList, ChoiceRow } from "@/components/choice-list"
import { SegmentedChoice } from "@/components/segmented-choice"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useT } from "@/lib/i18n/i18n"

import {
  AGENT_AREAS,
  AGENT_MODELS,
  AGENT_TONES,
  type AgentArea,
  type AgentInput,
} from "./agents-api"
import {
  AGENT_COLOURS,
  AGENT_JOB_MAX,
  AGENT_NAME_MAX,
  AGENT_TEXT_MAX,
  agentInk,
  AREA_DETAILS,
  MODEL_DETAILS,
  TONE_LABELS,
} from "./agents-model"

/**
 * The fields an agent is made of, shared by Create agent, the agent's
 * settings sheet and Settings › Agents, so each reads and checks the same.
 */
type FieldProps = {
  value: AgentInput
  onChange: (patch: Partial<AgentInput>) => void
  disabled?: boolean
}

export function AgentNameField({
  value,
  onChange,
  disabled,
  error,
  autoFocus,
}: FieldProps & { error?: string | null; autoFocus?: boolean }) {
  const t = useT()
  const id = useId()
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{t("agents.field.name")}</Label>
      <Input
        id={id}
        value={value.name}
        maxLength={AGENT_NAME_MAX}
        placeholder={t("agents.create.namePlaceholder")}
        disabled={disabled}
        autoFocus={autoFocus}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => onChange({ name: event.target.value })}
      />
      {error ? (
        <p id={`${id}-error`} className="text-xs text-destructive-foreground">
          {error}
        </p>
      ) : null}
    </div>
  )
}

export function AgentJobField({ value, onChange, disabled }: FieldProps) {
  const t = useT()
  const id = useId()
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{t("agents.field.job")}</Label>
      <Input
        id={id}
        value={value.job}
        maxLength={AGENT_JOB_MAX}
        placeholder={t("agents.create.jobPlaceholder")}
        disabled={disabled}
        onChange={(event) => onChange({ job: event.target.value })}
      />
    </div>
  )
}

export function AgentColourField({ value, onChange, disabled }: FieldProps) {
  const t = useT()
  return (
    <fieldset className="flex flex-col gap-2" disabled={disabled}>
      <legend className="mb-2 text-sm font-medium">
        {t("agents.field.colour")}
      </legend>
      <div className="flex flex-wrap gap-2">
        {AGENT_COLOURS.map((colour, index) => {
          const chosen = colour.value === value.colour
          return (
            <Button
              key={colour.value}
              type="button"
              variant="swatch"
              size="icon"
              aria-pressed={chosen}
              aria-label={t("agents.field.colourOption", {
                number: index + 1,
              })}
              onClick={() => onChange({ colour: colour.value })}
              style={
                {
                  "--swatch": colour.value,
                  "--swatch-ink": agentInk(colour.value),
                } as CSSProperties
              }
            >
              {chosen ? (
                <HugeiconsIcon icon={Tick02Icon} size={16} aria-hidden="true" />
              ) : null}
            </Button>
          )
        })}
      </div>
    </fieldset>
  )
}

export function AgentInstructionsField({
  value,
  onChange,
  disabled,
  autoFocus,
}: FieldProps & { autoFocus?: boolean }) {
  const t = useT()
  const id = useId()
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{t("agents.field.instructions")}</Label>
      <Textarea
        id={id}
        value={value.instructions}
        rows={6}
        maxLength={AGENT_TEXT_MAX}
        dir="auto"
        placeholder={t("agents.create.instructionsPlaceholder")}
        disabled={disabled}
        autoFocus={autoFocus}
        onChange={(event) => onChange({ instructions: event.target.value })}
      />
    </div>
  )
}

/** The model as answer rows in Create agent; settings use `AgentModelSelect`. */
export function AgentModelChoices({ value, onChange, disabled }: FieldProps) {
  const t = useT()
  return (
    <ChoiceList label={t("agents.field.model")}>
      {AGENT_MODELS.map((model) => (
        <li key={model}>
          <ChoiceRow
            trailing="dot"
            selected={value.model === model}
            disabled={disabled}
            label={t(MODEL_DETAILS[model].label)}
            hint={t(MODEL_DETAILS[model].hint)}
            leading={null}
            onClick={() => onChange({ model })}
          />
        </li>
      ))}
    </ChoiceList>
  )
}

export function AgentModelSegments({ value, onChange }: FieldProps) {
  const t = useT()
  return (
    <SegmentedChoice
      label={t("agents.field.model")}
      value={value.model}
      options={AGENT_MODELS.map((model) => ({
        value: model,
        text: t(MODEL_DETAILS[model].label),
      }))}
      onValueChange={(model) =>
        onChange({ model: model as AgentInput["model"] })
      }
    />
  )
}

export function AgentToneField({ value, onChange }: FieldProps) {
  const t = useT()
  return (
    <SegmentedChoice
      label={t("agents.field.tone")}
      value={value.tone}
      options={AGENT_TONES.map((tone) => ({
        value: tone,
        text: t(TONE_LABELS[tone]),
      }))}
      onValueChange={(tone) => onChange({ tone: tone as AgentInput["tone"] })}
    />
  )
}

export function AgentCanReadField({
  value,
  onChange,
  disabled,
  error,
}: FieldProps & { error?: string | null }) {
  const t = useT()
  const id = useId()
  const toggle = (area: AgentArea, on: boolean) =>
    onChange({
      can_read: on
        ? AGENT_AREAS.filter(
            (entry) => entry === area || value.can_read.includes(entry)
          )
        : value.can_read.filter((entry) => entry !== area),
    })
  return (
    <fieldset
      className="flex flex-col gap-2"
      disabled={disabled}
      aria-describedby={error ? `${id}-error` : undefined}
    >
      <legend className="mb-2 text-sm font-medium">
        {t("agents.field.canRead")}
      </legend>
      <ul className="flex flex-col gap-1">
        {AGENT_AREAS.map((area) => {
          const details = AREA_DETAILS[area]
          const checked = value.can_read.includes(area)
          return (
            <li key={area}>
              <label className="flex w-full cursor-pointer items-center gap-3 py-2">
                <HugeiconsIcon
                  icon={details.icon}
                  size={16}
                  aria-hidden="true"
                  className="shrink-0 text-muted-foreground"
                />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-sm font-medium">
                    {t(details.label)}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {t(details.hint)}
                  </span>
                </span>
                <Checkbox
                  checked={checked}
                  disabled={disabled}
                  onCheckedChange={(next) => toggle(area, next === true)}
                />
              </label>
            </li>
          )
        })}
      </ul>
      {error ? (
        <p id={`${id}-error`} className="text-xs text-destructive-foreground">
          {error}
        </p>
      ) : null}
    </fieldset>
  )
}

export function AgentAlwaysKnowField({
  value,
  onChange,
  disabled,
}: FieldProps) {
  const t = useT()
  const id = useId()
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{t("agents.field.alwaysKnowLong")}</Label>
      <Textarea
        id={id}
        value={value.always_know}
        rows={3}
        maxLength={AGENT_TEXT_MAX}
        dir="auto"
        placeholder={t("agents.create.alwaysKnowPlaceholder")}
        disabled={disabled}
        onChange={(event) => onChange({ always_know: event.target.value })}
      />
    </div>
  )
}

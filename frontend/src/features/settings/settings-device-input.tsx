import { useState } from "react"

import { Button } from "@/components/ui/button"
import { SettingsGroup, SettingsRow } from "@/components/settings-rows"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import {
  DEFAULT_KEYBOARD_WEDGE_CONFIG,
  readKeyboardWedgeConfig,
  shouldSubmitKeyboardWedge,
  writeKeyboardWedgeConfig,
  type KeyboardWedgeSuffix,
} from "@/lib/keyboard-wedge"
import { fetchVariantByBarcode } from "@/lib/api"
import { useT } from "@/lib/i18n/i18n"

import { SectionHeader } from "./settings-chrome"

/** Key names as printed on the keyboard, in every language. */
const SUFFIX_KEY_NAMES: Readonly<Record<KeyboardWedgeSuffix, string>> = {
  enter: "Enter",
  tab: "Tab",
}

export function DeviceInputSection() {
  const t = useT()
  const [suffix, setSuffix] = useState<KeyboardWedgeSuffix>(
    () => readKeyboardWedgeConfig().suffix
  )
  const [sample, setSample] = useState("")
  const [isChecking, setIsChecking] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  function changeSuffix(nextSuffix: KeyboardWedgeSuffix) {
    setSuffix(nextSuffix)
    writeKeyboardWedgeConfig({ suffix: nextSuffix })
    setResult(null)
    setError(null)
  }

  async function verifySample() {
    const barcode = sample.trim()
    if (!barcode) {
      setResult(null)
      setError(t("settings.devices.sampleRequired"))
      return
    }

    setIsChecking(true)
    setResult(null)
    setError(null)
    try {
      const variant = await fetchVariantByBarcode(barcode)
      setResult(
        t("settings.devices.found", { name: variant.name, code: variant.sku })
      )
      setSample("")
    } catch {
      setError(t("settings.devices.notFound"))
    } finally {
      setIsChecking(false)
    }
  }

  return (
    <section
      aria-labelledby="device-input-heading"
      className="flex min-w-0 flex-col gap-6"
    >
      <SectionHeader
        section="devices"
        id="device-input-heading"
        title={t("settings.section.devices")}
        description={t("settings.devices.description")}
      />

      <SettingsGroup title={t("settings.devices.scannerGroup")}>
        <SettingsRow
          label={t("settings.devices.endingKey")}
          description={t("settings.devices.endingKeyHelp", {
            key: SUFFIX_KEY_NAMES[DEFAULT_KEYBOARD_WEDGE_CONFIG.suffix],
          })}
        >
          {(control) => (
            <RadioGroup
              {...control}
              value={suffix}
              onValueChange={(value) => {
                if (value === "enter" || value === "tab") changeSuffix(value)
              }}
              className="grid grid-cols-2"
            >
              {(["enter", "tab"] as const).map((value) => (
                <FieldLabel
                  key={value}
                  htmlFor={`scanner-suffix-${value}`}
                  className="*:data-[slot=field]:min-h-11"
                >
                  <Field orientation="horizontal">
                    <RadioGroupItem
                      id={`scanner-suffix-${value}`}
                      value={value}
                    />
                    {/* Keyboard key names stay as printed on the key. */}
                    <span className="font-medium" dir="ltr">
                      {SUFFIX_KEY_NAMES[value]}
                    </span>
                  </Field>
                </FieldLabel>
              ))}
            </RadioGroup>
          )}
        </SettingsRow>
        <SettingsRow
          label={t("settings.devices.testScan")}
          description={t("settings.devices.testScanHelp")}
          htmlFor="scanner-calibration-sample"
          error={error ?? undefined}
        >
          {(control) => (
            <>
              <Input
                {...control}
                value={sample}
                autoComplete="off"
                onChange={(event) => setSample(event.target.value)}
                onKeyDown={(event) => {
                  if (
                    shouldSubmitKeyboardWedge({
                      key: event.key,
                      suffix,
                      value: sample,
                      shiftKey: event.shiftKey,
                      altKey: event.altKey,
                      ctrlKey: event.ctrlKey,
                      metaKey: event.metaKey,
                    })
                  ) {
                    event.preventDefault()
                    void verifySample()
                  }
                }}
              />
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void verifySample()}
                  disabled={isChecking}
                >
                  {isChecking
                    ? t("settings.devices.checking")
                    : t("settings.devices.testScanner")}
                </Button>
                {result ? (
                  <p className="text-sm text-primary" role="status">
                    {result}
                  </p>
                ) : null}
              </div>
            </>
          )}
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup
        title={t("settings.devices.printerGroup")}
        description={t("settings.devices.note")}
      >
        <ol className="flex list-decimal flex-col gap-2 py-4 ps-4 text-sm text-muted-foreground">
          <li>{t("settings.devices.step1")}</li>
          <li>{t("settings.devices.step2")}</li>
          <li>{t("settings.devices.step3")}</li>
        </ol>
      </SettingsGroup>
    </section>
  )
}

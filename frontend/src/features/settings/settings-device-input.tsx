import { useState } from "react"

import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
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

import { SectionHeader } from "./settings-chrome"

export function DeviceInputSection() {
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
      setError("Scan or enter a barcode before verification.")
      return
    }

    setIsChecking(true)
    setResult(null)
    setError(null)
    try {
      const variant = await fetchVariantByBarcode(barcode)
      setResult(`Resolved uniquely: ${variant.sku} · ${variant.name}`)
      setSample("")
    } catch {
      setError(
        "Barcode not found. Check the product's barcode, the scanner's ending key and its barcode type."
      )
    } finally {
      setIsChecking(false)
    }
  }

  return (
    <section
      aria-labelledby="device-input-heading"
      className="flex min-w-0 flex-col gap-4"
    >
      <SectionHeader
        id="device-input-heading"
        title="Printer and scanner"
        description="Settings for this device only. Nothing here changes products, stock or shop settings."
      />

      <FieldGroup density="comfortable" className="max-w-xl">
        <Field>
          <FieldLabel>Scanner ending key</FieldLabel>
          <RadioGroup
            aria-label="Scanner ending key"
            value={suffix}
            onValueChange={(value) => {
              if (value === "enter" || value === "tab") changeSuffix(value)
            }}
            className="grid grid-cols-2"
          >
            {(
              [
                ["enter", "Enter"],
                ["tab", "Tab"],
              ] as const
            ).map(([value, label]) => (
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
                  <span className="font-medium">{label}</span>
                </Field>
              </FieldLabel>
            ))}
          </RadioGroup>
          <FieldDescription>
            Choose the key your scanner presses after each scan. This choice
            stays in this browser only; the default is{" "}
            {DEFAULT_KEYBOARD_WEDGE_CONFIG.suffix}.
          </FieldDescription>
        </Field>

        <Field data-invalid={Boolean(error)}>
          <FieldLabel htmlFor="scanner-calibration-sample">
            Scanner verification sample
          </FieldLabel>
          <Input
            id="scanner-calibration-sample"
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
          <FieldDescription>
            Scan a barcode you know is saved. A match shows the scanner and the
            product lookup work; it does not prove the printer prints clearly.
          </FieldDescription>
        </Field>

        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            onClick={() => void verifySample()}
            disabled={isChecking}
          >
            {isChecking ? "Checking barcode" : "Verify scanner"}
          </Button>
          {result ? (
            <p className="text-sm text-primary" role="status">
              {result}
            </p>
          ) : null}
          {error ? (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      </FieldGroup>

      <ol className="flex list-decimal flex-col gap-2 ps-5 text-sm text-muted-foreground">
        <li>
          Select exact loaded label template in Catalog, print one test label at
          100% browser scale.
        </li>
        <li>
          Measure printed width and height with a ruler. Adjust printer driver
          media/scale, not app dimensions.
        </li>
        <li>
          Scan the test label here and check that it finds exactly one product
          code and item. Test again after each printer or scanner change.
        </li>
      </ol>
      <p className="text-xs text-muted-foreground">
        Browser cannot detect printer, scanner, media, or scan quality.
        Unsupported hardware remains usable through normal keyboard entry.
      </p>
    </section>
  )
}

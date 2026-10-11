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
      setResult(`Found: ${variant.name} · Item code ${variant.sku}`)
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
            Test scan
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
            Scan a barcode you know is saved. If the item is found, the scanner
            works. It doesn't check how clearly labels print.
          </FieldDescription>
        </Field>

        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            onClick={() => void verifySample()}
            disabled={isChecking}
          >
            {isChecking ? "Checking barcode" : "Test scanner"}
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
          In Catalog, choose the label size loaded in your printer and print one
          test label at 100% size.
        </li>
        <li>
          Measure the printed label with a ruler. If the size is wrong, change
          the paper size or scale in your printer settings.
        </li>
        <li>
          Scan the test label here and check that it finds the right item. Test
          again after you change the printer or scanner.
        </li>
      </ol>
      <p className="text-xs text-muted-foreground">
        The app can't see your printer or scanner. If a scanner doesn't work,
        you can still type the code.
      </p>
    </section>
  )
}

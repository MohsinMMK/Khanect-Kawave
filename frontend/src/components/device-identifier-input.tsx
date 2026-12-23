import { useCallback, useEffect, useRef, useState } from "react"
import {
  BarcodeScanIcon,
  Copy01Icon,
  ClipboardIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { toast } from "@/lib/toast"

import { Button } from "@/components/ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { IdentifierCameraScanner } from "@/features/sell/identifier-camera-scanner"
import { useIsMobile } from "@/hooks/use-mobile"
import type { LabelCode } from "@/lib/label-codes"
import { selectForScan } from "@/lib/select-for-scan"

async function copyIdentifier(value: string, label: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value)
    toast.success(`${label} copied`)
  } catch (error) {
    console.error("Could not copy device identifier", error)
    toast.error("Could not copy. Select the number and copy it manually.")
  }
}

export function DeviceIdentifierValue({
  value,
  label,
}: {
  value: string
  label: string
}) {
  return (
    <span className="inline-flex max-w-full items-center gap-1">
      <bdi dir="ltr" className="min-w-0 break-all tabular-nums">
        {value}
      </bdi>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={`Copy ${label}`}
        title={`Copy ${label}`}
        onClick={() => void copyIdentifier(value, label)}
      >
        <HugeiconsIcon icon={Copy01Icon} aria-hidden="true" />
      </Button>
    </span>
  )
}

type DeviceIdentifierInputProps = {
  id: string
  label: string
  kind: "imei" | "serial"
  value: string
  onChange: (value: string) => void
  invalid?: boolean
  describedBy?: string
  disabled?: boolean
  /**
   * Reads every code on a box label instead of one, so a dual-SIM phone's
   * IMEI 1 and IMEI 2 (or a serial) can fill their own fields at once.
   */
  onLabel?: (codes: LabelCode[]) => void
}

export function DeviceIdentifierInput({
  id,
  label,
  kind,
  value,
  onChange,
  invalid,
  describedBy,
  disabled = false,
  onLabel,
}: DeviceIdentifierInputProps) {
  const isMobile = useIsMobile()
  const inputRef = useRef<HTMLInputElement>(null)
  const changeRef = useRef(onChange)
  useEffect(() => {
    changeRef.current = onChange
  }, [onChange])
  const [scannerOpen, setScannerOpen] = useState(false)
  const [pasting, setPasting] = useState(false)

  const acceptIdentifier = useCallback((identifier: string): void => {
    changeRef.current(identifier.trim())
    inputRef.current?.focus()
  }, [])

  async function pasteIdentifier(): Promise<void> {
    setPasting(true)
    try {
      const identifier = await navigator.clipboard.readText()
      if (!identifier.trim()) {
        toast.error(
          "Nothing is copied yet. Copy the IMEI or serial number first."
        )
        return
      }
      acceptIdentifier(identifier)
    } catch (error) {
      console.error("Could not paste device identifier", error)
      toast.error(
        "Could not read the clipboard. Paste into the field with your keyboard or touch menu."
      )
    } finally {
      setPasting(false)
    }
  }

  return (
    <>
      <InputGroup>
        <InputGroupInput
          ref={inputRef}
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onFocus={selectForScan}
          inputMode={kind === "imei" ? "numeric" : "text"}
          dir={kind === "imei" ? "ltr" : "auto"}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          disabled={disabled}
          readOnly={pasting}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return
            // A scanner ends with Enter: the form stays open, and the next
            // scan here replaces this number instead of adding to it.
            event.preventDefault()
            event.currentTarget.select()
          }}
        />
        <InputGroupAddon
          align={isMobile ? "block-end" : "inline-end"}
          // A record row on a phone is narrower than the three actions.
          className="max-md:flex-wrap"
        >
          <InputGroupButton
            size={isMobile ? "default" : "icon-xs"}
            aria-label={`Scan ${label} with camera`}
            title={`Scan ${label} with camera`}
            disabled={disabled || pasting}
            onClick={() => setScannerOpen(true)}
          >
            <HugeiconsIcon icon={BarcodeScanIcon} aria-hidden="true" />
            {isMobile ? "Scan" : null}
          </InputGroupButton>
          <InputGroupButton
            size={isMobile ? "default" : "icon-xs"}
            aria-label={`Paste ${label}`}
            title={`Paste ${label}`}
            disabled={disabled || pasting}
            onClick={() => void pasteIdentifier()}
          >
            <HugeiconsIcon icon={ClipboardIcon} aria-hidden="true" />
            {isMobile ? "Paste" : null}
          </InputGroupButton>
          <InputGroupButton
            size={isMobile ? "default" : "icon-xs"}
            aria-label={`Copy ${label}`}
            title={`Copy ${label}`}
            disabled={disabled || !value.trim()}
            onClick={() => void copyIdentifier(value.trim(), label)}
          >
            <HugeiconsIcon icon={Copy01Icon} aria-hidden="true" />
            {isMobile ? "Copy" : null}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      {scannerOpen ? (
        onLabel ? (
          <IdentifierCameraScanner
            onOpenChange={setScannerOpen}
            onLabel={(codes) => {
              onLabel(codes)
              inputRef.current?.focus()
            }}
          />
        ) : (
          <IdentifierCameraScanner
            onOpenChange={setScannerOpen}
            onScan={acceptIdentifier}
          />
        )
      ) : null}
    </>
  )
}

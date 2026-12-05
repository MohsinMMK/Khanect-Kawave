import { useState, type KeyboardEvent, type ReactNode, type Ref } from "react"
import { BarcodeScanIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { RecordFieldRow } from "@/components/record-profile"
import { FieldDescription } from "@/components/ui/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { IdentifierCameraScanner } from "@/features/sell/identifier-camera-scanner"
import {
  readKeyboardWedgeConfig,
  shouldSubmitKeyboardWedge,
} from "@/lib/keyboard-wedge"
import { labelCodeOf, type LabelCode } from "@/lib/label-codes"
import { useShopCapabilities } from "@/lib/settings-query"

/** The scan input's id, which the add form refocuses when it is rebuilt. */
export const SCAN_FIELD_ID = "new-item-scan"

/**
 * The code on a box label that says most about the item: the retail barcode,
 * else IMEI 1 (its first digits name the model), else a code that fits
 * nothing known. A lone serial or part number names no product, so it is
 * never looked up as the box barcode. With a barcode and an IMEI, IMEI 1
 * comes along for when nobody knows the barcode.
 */
function lookupCodes(
  codes: readonly LabelCode[]
): { code: string; imei?: string } | null {
  const barcode = labelCodeOf(codes, "barcode")
  const imei = labelCodeOf(codes, "imei")
  if (barcode) return imei ? { code: barcode, imei } : { code: barcode }
  const code = imei ?? labelCodeOf(codes, "other")
  return code ? { code } : null
}

/**
 * Scan to fill: a barcode scanner, the camera or typing a code and pressing
 * Enter reads the code and fills what the shop's records or an outside
 * source know about it. The note under the field says what was filled and
 * from where, and `result` lists it field by field; every field stays
 * editable.
 */
export function AddItemScanField({
  value,
  onChange,
  onScan,
  note,
  pending,
  result,
  disabled = false,
  inputRef,
}: {
  value: string
  onChange: (value: string) => void
  /** `imei` is IMEI 1 from the same box label, for when `code` is unknown. */
  onScan: (code: string, imei?: string) => void
  /** What the last scan filled, in plain words. */
  note: string | null
  pending: boolean
  /** What an outside source filled, field by field, under the note. */
  result?: ReactNode
  disabled?: boolean
  /** The input, for the sheet to open on it: a scanner types straight in. */
  inputRef?: Ref<HTMLInputElement>
}) {
  const [cameraOpen, setCameraOpen] = useState(false)
  const devicesOn = useShopCapabilities().device_identity

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.repeat) return
    const submit = shouldSubmitKeyboardWedge({
      key: event.key,
      suffix: readKeyboardWedgeConfig().suffix,
      value,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
    })
    // Enter never saves the item from here: a scanner ends every code with it.
    if (event.key === "Enter" || submit) event.preventDefault()
    if (submit || (event.key === "Enter" && value.trim())) {
      onScan(value)
      // The next scan replaces this code instead of adding to it.
      event.currentTarget.select()
    }
  }

  return (
    <RecordFieldRow label="Scan to fill" htmlFor={SCAN_FIELD_ID}>
      <InputGroup>
        <InputGroupInput
          ref={inputRef}
          id={SCAN_FIELD_ID}
          value={value}
          autoComplete="off"
          spellCheck={false}
          dir="ltr"
          enterKeyHint="search"
          placeholder={
            devicesOn
              ? "Scan or type a barcode, item code or IMEI"
              : "Scan or type a barcode or item code"
          }
          disabled={disabled}
          readOnly={pending}
          aria-busy={pending}
          aria-describedby="new-item-scan-note"
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <InputGroupAddon align="inline-end">
          {pending ? <Spinner aria-label="Looking up the code" /> : null}
          <InputGroupButton
            size="icon-sm"
            aria-label="Scan with camera"
            aria-haspopup="dialog"
            aria-expanded={cameraOpen}
            disabled={disabled || pending}
            onClick={() => setCameraOpen(true)}
          >
            <HugeiconsIcon icon={BarcodeScanIcon} aria-hidden="true" />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      {/* Says what a scan found; kept for screen readers while empty. */}
      <FieldDescription
        id="new-item-scan-note"
        role="status"
        className={note ? undefined : "sr-only"}
      >
        {note}
      </FieldDescription>
      {result}
      {cameraOpen ? (
        <IdentifierCameraScanner
          title="Scan to fill"
          onOpenChange={setCameraOpen}
          onLabel={(codes) => {
            const read = lookupCodes(codes)
            if (!read) return
            onChange(read.code)
            onScan(read.code, read.imei)
          }}
          swappable={false}
        />
      ) : null}
    </RecordFieldRow>
  )
}

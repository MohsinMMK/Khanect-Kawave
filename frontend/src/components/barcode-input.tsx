import type { ComponentProps } from "react"

import { ScanCameraButton } from "@/components/scan-camera-button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { selectAfterScan, selectForScan } from "@/lib/select-for-scan"

/**
 * A field that keeps an item's barcode: scanned with a handheld scanner or
 * the camera, or typed.
 */
export function BarcodeInput({
  value,
  onValueChange,
  disabled,
  ...props
}: Omit<
  ComponentProps<typeof InputGroupInput>,
  "value" | "onChange" | "onFocus" | "onKeyDown"
> & {
  value: string
  onValueChange: (value: string) => void
}) {
  return (
    <InputGroup data-disabled={disabled || undefined}>
      <InputGroupInput
        dir="ltr"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="done"
        {...props}
        value={value}
        disabled={disabled}
        onChange={(event) => onValueChange(event.target.value)}
        onFocus={selectForScan}
        onKeyDown={selectAfterScan}
      />
      <InputGroupAddon align="inline-end">
        <ScanCameraButton
          label="Scan barcode with camera"
          title="Scan barcode"
          description="Point the camera at the barcode on the box."
          onScan={onValueChange}
          disabled={disabled}
        />
      </InputGroupAddon>
    </InputGroup>
  )
}

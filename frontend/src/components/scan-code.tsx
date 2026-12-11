import QRCode from "react-qr-code"

import { AspectRatio } from "@/components/ui/aspect-ratio"

/**
 * A code for someone to scan off this screen: black on white in every theme,
 * so any camera reads it.
 */
export function ScanCode({ value, label }: { value: string; label: string }) {
  return (
    <div className="w-full max-w-48 rounded-lg bg-white p-4">
      <AspectRatio ratio={1} role="img" aria-label={label}>
        <QRCode value={value} size={256} className="size-full" />
      </AspectRatio>
    </div>
  )
}

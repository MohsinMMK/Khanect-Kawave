import { useRef, useState } from "react"
import QRCode from "react-qr-code"

import { FormSheet } from "@/components/form-sheet"
import { AspectRatio } from "@/components/ui/aspect-ratio"
import { Button } from "@/components/ui/button"

/** QR contrast and quiet zones stay black/white in every theme and on paper. */
export function ReceiptCode({
  value,
  responsive = false,
}: {
  value: string
  responsive?: boolean
}) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)

  return (
    <>
      <Button
        ref={triggerRef}
        type="button"
        variant="receipt-code"
        size={responsive ? "receipt-code-responsive" : "receipt-code"}
        aria-label={`Enlarge receipt code ${value}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <AspectRatio
          ratio={1}
          className="w-full"
          role="img"
          aria-label={`Receipt code ${value}`}
        >
          <QRCode value={value} size={256} className="size-full" />
        </AspectRatio>
      </Button>
      <FormSheet
        open={open}
        onOpenChange={setOpen}
        title={`Receipt code ${value}`}
        description="Scan to read this purchase number."
        contentSizing="content"
        printHidden
        returnFocusRef={triggerRef}
        initialFocusRef={closeRef}
        showMobileClose={false}
        footerDensity="compact"
        footer={
          <Button
            ref={closeRef}
            type="button"
            variant="outline"
            className="w-full"
            aria-label="Close receipt code"
            onClick={() => setOpen(false)}
          >
            Close
          </Button>
        }
      >
        <div className="mx-auto w-full max-w-[min(20rem,40dvh)] bg-white p-4">
          <AspectRatio
            ratio={1}
            role="img"
            aria-label={`Enlarged receipt code ${value}`}
          >
            <QRCode value={value} size={512} className="size-full" />
          </AspectRatio>
        </div>
      </FormSheet>
    </>
  )
}

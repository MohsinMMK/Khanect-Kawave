import { useEffect, useRef, useState } from "react"
import type { IScannerControls } from "@zxing/browser"

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer"
import { useIsMobile } from "@/hooks/use-mobile"

type IdentifierCameraScannerProps = {
  onOpenChange: (open: boolean) => void
  onScan: (identifier: string) => void
}

function cameraErrorMessage(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError") {
      return "Camera access was blocked. Allow it in your browser or type the identifier."
    }
    if (error.name === "NotFoundError") {
      return "No camera was found. Type the identifier or use a connected scanner."
    }
    if (error.name === "NotReadableError") {
      return "The camera is busy. Close other camera apps and try again."
    }
  }
  console.error("Could not start the IMEI camera scanner", error)
  return "Camera scanning could not start. Type the identifier or use a connected scanner."
}

export function IdentifierCameraScanner({
  onOpenChange,
  onScan,
}: IdentifierCameraScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [cameraReady, setCameraReady] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const isMobile = useIsMobile()

  useEffect(() => {
    let cancelled = false
    let scanComplete = false
    let controls: IScannerControls | null = null

    async function startCamera() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError(
          "Camera scanning is unavailable here. Use a secure browser connection, type the identifier, or use a connected scanner."
        )
        return
      }

      try {
        const { BrowserMultiFormatReader } = await import("@zxing/browser")
        if (cancelled || !videoRef.current) return

        const reader = new BrowserMultiFormatReader()
        const startedControls = await reader.decodeFromConstraints(
          { audio: false, video: { facingMode: { ideal: "environment" } } },
          videoRef.current,
          (result, _error, activeControls) => {
            if (cancelled || scanComplete || !result) return
            const identifier = result.getText().trim()
            if (!identifier) return

            scanComplete = true
            activeControls.stop()
            onScan(identifier)
            onOpenChange(false)
          }
        )
        controls = startedControls
        if (cancelled || scanComplete) {
          startedControls.stop()
        } else {
          setCameraReady(true)
        }
      } catch (error) {
        if (!cancelled && !scanComplete) {
          setCameraError(cameraErrorMessage(error))
        }
      }
    }

    void startCamera()
    return () => {
      cancelled = true
      controls?.stop()
    }
  }, [isMobile, onOpenChange, onScan])

  const preview = !cameraError ? (
    <div className="relative aspect-[4/3] overflow-hidden rounded-lg bg-black">
      <video
        ref={videoRef}
        autoPlay
        muted
        playsInline
        aria-label="Camera preview for IMEI or serial barcode"
        className="h-full w-full object-cover"
      />
      <div
        className="pointer-events-none absolute inset-[18%_8%] rounded-lg border-2 border-white/80"
        aria-hidden="true"
      />
    </div>
  ) : null
  const status = (
    <p role={cameraError ? "alert" : "status"} className="text-sm">
      {cameraError ??
        (cameraReady
          ? "Hold the barcode steady inside the frame."
          : "Starting camera…")}
    </p>
  )
  const cancelButton = (
    <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
      Cancel
    </Button>
  )

  if (isMobile) {
    return (
      <Drawer open onOpenChange={onOpenChange} showSwipeHandle>
        <DrawerContent className="[--drawer-inset:0px] data-[swipe-axis=y]:[--drawer-content-max-height:calc(100dvh-1rem)]">
          <DrawerHeader>
            <DrawerTitle>Scan IMEI or serial</DrawerTitle>
            <DrawerDescription>
              Point the camera at the barcode on the device label. Check the
              captured identifier before adding the device.
            </DrawerDescription>
          </DrawerHeader>
          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-4 py-4">
            {preview}
            {status}
          </div>
          <DrawerFooter>{cancelButton}</DrawerFooter>
        </DrawerContent>
      </Drawer>
    )
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Scan IMEI or serial</DialogTitle>
          <DialogDescription>
            Point the camera at the barcode on the device label. Check the
            captured identifier before adding the device.
          </DialogDescription>
        </DialogHeader>
        {preview}
        {status}
        <DialogFooter>{cancelButton}</DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

import { useEffect, useEffectEvent, useRef, useState } from "react"
import type { IScannerControls } from "@zxing/browser"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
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
  title?: string
  description?: string
}

/** Why the camera could not start; drives the guidance and Try again. */
type CameraProblem =
  | { kind: "denied" }
  | { kind: "insecure" }
  | { kind: "not_found" }
  | { kind: "busy" }
  | { kind: "failed" }

const DEFAULT_TITLE = "Scan IMEI or serial"
const DEFAULT_DESCRIPTION =
  "Point the camera at the barcode on the device label. Check the captured identifier before adding the device."
const WITHOUT_CAMERA =
  "A USB or Bluetooth barcode scanner, or typing the code, works without the camera."

function cameraProblem(error: unknown): CameraProblem {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError" || error.name === "SecurityError") {
      return { kind: "denied" }
    }
    if (error.name === "NotFoundError" || error.name === "OverconstrainedError")
      return { kind: "not_found" }
    if (error.name === "NotReadableError" || error.name === "AbortError") {
      return { kind: "busy" }
    }
  }
  console.error("Could not start the camera scanner", error)
  return { kind: "failed" }
}

/**
 * The browser's saved camera permission when it can be read without asking.
 * Browsers without the Permissions API (or without the "camera" name) return
 * null, and the scanner simply tries the camera.
 */
async function readCameraPermission(): Promise<PermissionStatus | null> {
  try {
    return (
      (await navigator.permissions?.query({
        name: "camera" as PermissionName,
      })) ?? null
    )
  } catch {
    return null
  }
}

function CameraProblemNotice({ problem }: { problem: CameraProblem }) {
  if (problem.kind === "denied") {
    return (
      <Alert variant="warning">
        <AlertTitle>Camera access is blocked for this site</AlertTitle>
        <AlertDescription>
          <ul className="list-disc ps-4">
            <li>
              Allow the camera from the site settings icon in the browser’s
              address bar, then choose Try again.
            </li>
            <li>
              On a Mac, also allow your browser in System Settings → Privacy
              &amp; Security → Camera.
            </li>
            <li>{WITHOUT_CAMERA}</li>
          </ul>
        </AlertDescription>
      </Alert>
    )
  }
  const copy: Record<
    Exclude<CameraProblem["kind"], "denied">,
    { title: string; description: string }
  > = {
    insecure: {
      title: "Camera scanning is unavailable here",
      description: `Open Khanect over a secure (https) connection to use the camera. ${WITHOUT_CAMERA}`,
    },
    not_found: {
      title: "No camera was found",
      description: `Connect a camera and try again. ${WITHOUT_CAMERA}`,
    },
    busy: {
      title: "The camera is busy",
      description: `Close other apps or tabs using the camera and try again. ${WITHOUT_CAMERA}`,
    },
    failed: {
      title: "Camera scanning could not start",
      description: `Try again. ${WITHOUT_CAMERA}`,
    },
  }
  const { title, description } = copy[problem.kind]
  return (
    <Alert variant="warning">
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{description}</AlertDescription>
    </Alert>
  )
}

/**
 * Camera barcode capture in a desktop dialog or phone drawer. The camera
 * starts once per open (and again on Try again or a layout switch); parent
 * re-renders never restart it because the callbacks are read as effect
 * events. A saved "denied" camera permission shows the guidance without a
 * failing camera request.
 */
export function IdentifierCameraScanner({
  onOpenChange,
  onScan,
  title = DEFAULT_TITLE,
  description = DEFAULT_DESCRIPTION,
}: IdentifierCameraScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [cameraReady, setCameraReady] = useState(false)
  const [problem, setProblem] = useState<CameraProblem | null>(null)
  const [attempt, setAttempt] = useState(0)
  const isMobile = useIsMobile()

  const completeScan = useEffectEvent((identifier: string) => {
    onScan(identifier)
    onOpenChange(false)
  })

  function retry() {
    setProblem(null)
    setCameraReady(false)
    setAttempt((current) => current + 1)
  }
  const retryFromEffect = useEffectEvent(retry)

  useEffect(() => {
    let cancelled = false
    let scanComplete = false
    let controls: IScannerControls | null = null
    let permission: PermissionStatus | null = null
    const onPermissionChange = () => {
      if (!cancelled && permission?.state !== "denied") retryFromEffect()
    }

    async function startCamera() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setProblem({ kind: "insecure" })
        return
      }

      permission = await readCameraPermission()
      if (cancelled) return
      if (permission?.state === "denied") {
        // Re-offer the camera as soon as the browser setting changes.
        permission.addEventListener?.("change", onPermissionChange)
        setProblem({ kind: "denied" })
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
            completeScan(identifier)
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
          setProblem(cameraProblem(error))
        }
      }
    }

    void startCamera()
    return () => {
      cancelled = true
      controls?.stop()
      permission?.removeEventListener?.("change", onPermissionChange)
    }
  }, [isMobile, attempt])

  const preview = !problem ? (
    <div className="relative aspect-[4/3] overflow-hidden rounded-lg bg-black">
      <video
        ref={videoRef}
        autoPlay
        muted
        playsInline
        aria-label="Camera preview for barcode scanning"
        className="h-full w-full object-cover"
      />
      <div
        className="pointer-events-none absolute inset-[18%_8%] rounded-lg border-2 border-white/80"
        aria-hidden="true"
      />
    </div>
  ) : null
  const status = problem ? (
    <CameraProblemNotice problem={problem} />
  ) : (
    <p role="status" className="text-sm">
      {cameraReady
        ? "Hold the barcode steady inside the frame."
        : "Starting camera…"}
    </p>
  )
  const actions = (
    <>
      <Button
        type="button"
        variant="outline"
        onClick={() => onOpenChange(false)}
      >
        Cancel
      </Button>
      {problem && problem.kind !== "insecure" ? (
        <Button type="button" onClick={retry}>
          Try again
        </Button>
      ) : null}
    </>
  )

  if (isMobile) {
    return (
      <Drawer open onOpenChange={onOpenChange} showSwipeHandle>
        <DrawerContent className="[--drawer-inset:0px] data-[swipe-axis=y]:[--drawer-content-max-height:calc(100dvh-1rem)]">
          <DrawerHeader>
            <DrawerTitle>{title}</DrawerTitle>
            <DrawerDescription>{description}</DrawerDescription>
          </DrawerHeader>
          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-4 py-4">
            {preview}
            {status}
          </div>
          <DrawerFooter>{actions}</DrawerFooter>
        </DrawerContent>
      </Drawer>
    )
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {preview}
        {status}
        <DialogFooter>{actions}</DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

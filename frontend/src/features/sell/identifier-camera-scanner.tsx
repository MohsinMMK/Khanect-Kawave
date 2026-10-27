import { Fragment, useEffect, useEffectEvent, useRef, useState } from "react"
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
import {
  addLabelSighting,
  labelCodeNames,
  trustedLabelCodes,
  type LabelCode,
  type LabelSighting,
} from "@/lib/label-codes"

type IdentifierCameraScannerProps = {
  onOpenChange: (open: boolean) => void
  onScan: (identifier: string) => void
  /**
   * Reads a whole box label instead of one code: the camera keeps reading,
   * lists every code it has read twice, and hands them over sorted (IMEIs
   * first) when staff choose Use these codes.
   */
  onLabel?: (codes: LabelCode[]) => void
  /**
   * Offers Swap IMEI 1 and 2 on a dual-SIM label. Off where only one code
   * is used, such as a lookup, since both IMEIs name the same model.
   */
  swappable?: boolean
  title?: string
  description?: string
}

/** The browser's own barcode reader, which reads every code in a frame. */
type NativeBarcodeDetector = {
  detect: (
    source: HTMLVideoElement
  ) => Promise<{ rawValue: string; boundingBox: DOMRectReadOnly }[]>
}

function nativeBarcodeDetector(): NativeBarcodeDetector | null {
  const Detector = (
    window as { BarcodeDetector?: new () => NativeBarcodeDetector }
  ).BarcodeDetector
  try {
    return Detector ? new Detector() : null
  } catch {
    return null
  }
}

/** How far down the video a code sits, 0 at the top, when it can tell. */
function heightIn(video: HTMLVideoElement | null, y: number | undefined) {
  return video?.videoHeight && y !== undefined ? y / video.videoHeight : null
}

/** The label's codes with IMEI 1 and IMEI 2 traded places. */
function swapImeis(codes: readonly LabelCode[]): LabelCode[] {
  const imeis = codes.filter((code) => code.kind === "imei")
  if (imeis.length < 2) return [...codes]
  return codes.map((code) =>
    code === imeis[0] ? imeis[1] : code === imeis[1] ? imeis[0] : code
  )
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
const LABEL_TITLE = "Scan box label"
const LABEL_DESCRIPTION =
  "Point the camera at the label on the box. Every barcode on it is read."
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
  onLabel,
  swappable = true,
  title,
  description,
}: IdentifierCameraScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [cameraReady, setCameraReady] = useState(false)
  const [problem, setProblem] = useState<CameraProblem | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [sightings, setSightings] = useState<LabelSighting[]>([])
  const [swapped, setSwapped] = useState(false)
  const isMobile = useIsMobile()
  const labelMode = onLabel !== undefined
  const read = trustedLabelCodes(sightings)
  const codes = swapped ? swapImeis(read) : read
  const names = labelCodeNames(codes)
  const imeiCount = codes.filter((code) => code.kind === "imei").length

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
    let detectTimer: number | undefined
    const detector = labelMode ? nativeBarcodeDetector() : null
    const seeCode = (text: string, top: number | null) =>
      setSightings((current) => addLabelSighting(current, text, top))

    /** Reads every code in the frame with the browser's reader, if any. */
    function detectFrames() {
      const video = videoRef.current
      if (cancelled || !detector || !video) return
      const next = () => {
        if (!cancelled) detectTimer = window.setTimeout(detectFrames, 200)
      }
      if (video.readyState < 2) return next()
      detector
        .detect(video)
        .then((found) => {
          if (cancelled) return
          for (const code of found)
            seeCode(code.rawValue, heightIn(video, code.boundingBox.top))
        })
        .catch(() => undefined)
        .finally(next)
    }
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

        // A label is read code by code as the camera moves over it, so the
        // reader looks again sooner than for a single code.
        const reader = new BrowserMultiFormatReader(
          undefined,
          labelMode
            ? { delayBetweenScanAttempts: 150, delayBetweenScanSuccess: 150 }
            : undefined
        )
        const startedControls = await reader.decodeFromConstraints(
          { audio: false, video: { facingMode: { ideal: "environment" } } },
          videoRef.current,
          (result, _error, activeControls) => {
            if (cancelled || scanComplete || !result) return
            const identifier = result.getText().trim()
            if (!identifier) return
            if (labelMode) {
              const [point] = result.getResultPoints?.() ?? []
              seeCode(identifier, heightIn(videoRef.current, point?.getY()))
              return
            }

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
          detectFrames()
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
      window.clearTimeout(detectTimer)
      permission?.removeEventListener?.("change", onPermissionChange)
    }
  }, [isMobile, attempt, labelMode])

  function handOverCodes() {
    onLabel?.(codes)
    onOpenChange(false)
  }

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
      {labelMode ? null : (
        <div
          className="pointer-events-none absolute inset-[18%_8%] rounded-lg border-2 border-white/80"
          aria-hidden="true"
        />
      )}
    </div>
  ) : null
  const status = problem ? (
    <CameraProblemNotice problem={problem} />
  ) : (
    <p role="status" className="text-sm">
      {!cameraReady
        ? "Starting camera…"
        : labelMode
          ? "Move the camera slowly across the label."
          : "Hold the barcode steady inside the frame."}
    </p>
  )
  const labelCodes =
    labelMode && codes.length > 0 ? (
      <dl
        aria-label="Codes read"
        className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm"
      >
        {codes.map((code, index) => (
          <Fragment key={code.value}>
            <dt className="text-muted-foreground">{names[index]}</dt>
            <dd className="min-w-0 break-all tabular-nums">
              <bdi dir="ltr">{code.value}</bdi>
            </dd>
          </Fragment>
        ))}
      </dl>
    ) : null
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
      {labelMode && swappable && !problem && imeiCount > 1 ? (
        <Button
          type="button"
          variant="outline"
          onClick={() => setSwapped((current) => !current)}
        >
          Swap IMEI 1 and 2
        </Button>
      ) : null}
      {labelMode && !problem ? (
        <Button
          type="button"
          disabled={codes.length === 0}
          onClick={handOverCodes}
        >
          Use these codes
        </Button>
      ) : null}
    </>
  )
  const heading = title ?? (labelMode ? LABEL_TITLE : DEFAULT_TITLE)
  const explanation =
    description ?? (labelMode ? LABEL_DESCRIPTION : DEFAULT_DESCRIPTION)

  if (isMobile) {
    return (
      <Drawer open onOpenChange={onOpenChange} showSwipeHandle>
        <DrawerContent size="full">
          <DrawerHeader>
            <DrawerTitle>{heading}</DrawerTitle>
            <DrawerDescription>{explanation}</DrawerDescription>
          </DrawerHeader>
          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-4 py-4">
            {preview}
            {status}
            {labelCodes}
          </div>
          <DrawerFooter>{actions}</DrawerFooter>
        </DrawerContent>
      </Drawer>
    )
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{heading}</DialogTitle>
          <DialogDescription>{explanation}</DialogDescription>
        </DialogHeader>
        {preview}
        {status}
        {labelCodes}
        <DialogFooter>{actions}</DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

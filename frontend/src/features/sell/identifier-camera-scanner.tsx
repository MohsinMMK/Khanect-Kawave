import { Fragment, useEffect, useEffectEvent, useRef, useState } from "react"
import { FlashlightIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { AppSelect } from "@/components/app-select"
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
import { Toggle } from "@/components/ui/toggle"
import { useIsMobile } from "@/hooks/use-mobile"
import {
  aimedCode,
  createCameraBarcodeReader,
  type CameraBarcodeReader,
  type CameraCode,
} from "@/lib/camera-barcodes"
import {
  hasLight,
  keepFocusing,
  listCameras,
  openCamera,
  readCameraChoice,
  setLight,
  writeCameraChoice,
  type CameraOption,
} from "@/lib/camera-choice"
import {
  addLabelFrame,
  labelCodeNames,
  trustedLabelCodes,
  type LabelCode,
  type LabelSighting,
} from "@/lib/label-codes"

type IdentifierCameraScannerProps = {
  onOpenChange: (open: boolean) => void
  /**
   * Offers Swap IMEI 1 and 2 on a dual-SIM label. Off where only one code
   * is used, such as a lookup, since both IMEIs name the same model.
   */
  swappable?: boolean
  title?: string
  description?: string
} & (
  | {
      /** Reads one code and closes. */
      onScan: (identifier: string) => void
      onLabel?: undefined
    }
  | {
      /**
       * Reads a whole box label instead of one code: the camera keeps
       * reading, lists every code it has read twice, and hands them over
       * sorted (IMEIs first) when staff choose Use these codes.
       */
      onLabel: (codes: LabelCode[]) => void
      onScan?: undefined
    }
)

/**
 * Frames that must agree on a single code, with no other code read between
 * them, before it is taken. The scanner closes on it and Sell adds the
 * device, so one misread frame is not enough.
 */
const AGREEING_FRAMES = 2

/** The shortest rest between two frames, in milliseconds. */
const FRAME_REST = 100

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
  | { kind: "stopped" }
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

/** Whether two lists name the same codes in the same order. */
function sameCodes(a: readonly LabelCode[], b: readonly LabelCode[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (code, index) =>
        code.kind === b[index].kind && code.value === b[index].value
    )
  )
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
    stopped: {
      title: "The camera stopped",
      description: `Check that it is still connected and try again. ${WITHOUT_CAMERA}`,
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
 * Camera barcode capture in a desktop dialog or phone drawer, with any
 * camera the device has: a phone's, a laptop's or a webcam. The camera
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
  const [cameras, setCameras] = useState<CameraOption[]>([])
  const [cameraId, setCameraId] = useState("")
  /** The open camera's picture track while it has a light, for the toggle. */
  const [lightTrack, setLightTrack] = useState<MediaStreamTrack | null>(null)
  const [lightOn, setLightOn] = useState(false)
  /** Every code the label's frames have read, counted outside React state. */
  const sightings = useRef<LabelSighting[]>([])
  /** The codes read often enough to list; the state changes only with them. */
  const [read, setRead] = useState<LabelCode[]>([])
  const listed = useRef<LabelCode[]>([])
  const [swapped, setSwapped] = useState(false)
  const isMobile = useIsMobile()
  const labelMode = onLabel !== undefined
  const codes = swapped ? swapImeis(read) : read
  const names = labelCodeNames(codes)
  const imeiCount = codes.filter((code) => code.kind === "imei").length

  const completeScan = useEffectEvent((identifier: string) => {
    onScan?.(identifier)
    onOpenChange(false)
  })

  function retry() {
    setProblem(null)
    setCameraReady(false)
    setAttempt((current) => current + 1)
  }
  const retryFromEffect = useEffectEvent(retry)

  function chooseCamera(id: string) {
    writeCameraChoice(id)
    setCameraId(id)
    retry()
  }

  async function switchLight(on: boolean) {
    if (!lightTrack) return
    try {
      await setLight(lightTrack, on)
      setLightOn(on)
    } catch {
      // The phone keeps its light to itself (low battery, another app).
      setLightTrack(null)
    }
  }

  useEffect(() => {
    let cancelled = false
    let stream: MediaStream | null = null
    let permission: PermissionStatus | null = null
    let frameTimer: number | undefined
    /** The single code the last frames agreed on, and how many did. */
    let aimed = { value: "", frames: 0 }

    /**
     * Counts what one frame read. The state changes only when the listed
     * codes do (one reaches `LABEL_SIGHTINGS` or changes place), not at every
     * frame, so the camera doesn't re-render the sheet at every read.
     */
    function seeLabel(video: HTMLVideoElement, found: CameraCode[]) {
      sightings.current = addLabelFrame(
        sightings.current,
        // One frame, so the heights of its codes compare with each other.
        found.map((code) => ({
          text: code.value,
          top: video.videoHeight ? code.top / video.videoHeight : null,
        }))
      )
      const trusted = trustedLabelCodes(sightings.current)
      if (sameCodes(listed.current, trusted)) return
      listed.current = trusted
      setRead(trusted)
    }

    /** Takes the code in the frame once enough frames in a row agree. */
    function seeAimedCode(video: HTMLVideoElement, found: CameraCode[]) {
      const code = aimedCode(found, video.videoWidth, video.videoHeight)
      // A blurred frame between two good ones does not start the count over.
      if (!code) return
      aimed = {
        value: code.value,
        frames: code.value === aimed.value ? aimed.frames + 1 : 1,
      }
      if (aimed.frames < AGREEING_FRAMES) return
      stopCamera()
      // Staff look at the box, not the screen; phones that can, buzz.
      navigator.vibrate?.(60)
      completeScan(code.value)
    }

    async function readFrames(reader: CameraBarcodeReader) {
      const video = videoRef.current
      if (cancelled || !video) return
      const started = performance.now()
      try {
        if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
          const found = await reader(video)
          if (cancelled) return
          if (labelMode) seeLabel(video, found)
          else seeAimedCode(video, found)
        }
      } catch (error) {
        if (cancelled) return
        stopCamera()
        setProblem(cameraProblem(error))
        return
      }
      if (cancelled) return
      // Rests as long as the read took, so a slow phone stays usable.
      frameTimer = window.setTimeout(
        () => void readFrames(reader),
        Math.max(FRAME_REST, performance.now() - started)
      )
    }

    function stopCamera() {
      cancelled = true
      window.clearTimeout(frameTimer)
      for (const track of stream?.getTracks() ?? []) track.stop()
    }

    const onPermissionChange = () => {
      if (!cancelled && permission?.state !== "denied") retryFromEffect()
    }
    /** A webcam plugged in or out while the scanner is open. */
    const onDeviceChange = () => {
      void listCameras().then((found) => {
        if (!cancelled) setCameras(found)
      })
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
        // The reader downloads while the camera starts.
        const loading = createCameraBarcodeReader()
        loading.catch(() => undefined)
        stream = await openCamera(readCameraChoice())
        const video = videoRef.current
        if (cancelled || !video) {
          for (const track of stream.getTracks()) track.stop()
          return
        }
        const track = stream.getVideoTracks()[0]
        // Unplugged, or taken away by the phone.
        track?.addEventListener("ended", () => {
          if (cancelled) return
          stopCamera()
          setProblem({ kind: "stopped" })
        })
        video.srcObject = stream
        await video.play()
        const reader = await loading
        if (cancelled) return
        if (track) {
          keepFocusing(track)
          setCameraId(track.getSettings().deviceId ?? "")
          setLightTrack(hasLight(track) ? track : null)
        }
        onDeviceChange()
        navigator.mediaDevices.addEventListener?.(
          "devicechange",
          onDeviceChange
        )
        setCameraReady(true)
        void readFrames(reader)
      } catch (error) {
        if (cancelled) return
        stopCamera()
        setProblem(cameraProblem(error))
      }
    }

    void startCamera()
    return () => {
      stopCamera()
      setLightTrack(null)
      setLightOn(false)
      permission?.removeEventListener?.("change", onPermissionChange)
      navigator.mediaDevices?.removeEventListener?.(
        "devicechange",
        onDeviceChange
      )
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
  const controls =
    !problem && (cameras.length > 1 || lightTrack) ? (
      <div className="flex items-center gap-2">
        {cameras.length > 1 ? (
          <AppSelect
            id="scanner-camera"
            aria-label="Camera"
            value={cameraId}
            onChange={chooseCamera}
            placeholder="Choose camera"
            options={cameras.map((camera) => ({
              value: camera.id,
              label: camera.label,
            }))}
          />
        ) : null}
        {lightTrack ? (
          <Toggle
            variant="outline"
            pressed={lightOn}
            onPressedChange={(on) => void switchLight(on)}
          >
            <HugeiconsIcon icon={FlashlightIcon} aria-hidden="true" />
            Light
          </Toggle>
        ) : null}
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
  // A polite live region, present before the first code, so a screen reader
  // hears each code as the camera reads it.
  const labelCodes = labelMode ? (
    <div aria-live="polite" className="empty:hidden">
      {codes.length > 0 ? (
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
      ) : null}
    </div>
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
            {controls}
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
        {controls}
        {status}
        {labelCodes}
        <DialogFooter>{actions}</DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

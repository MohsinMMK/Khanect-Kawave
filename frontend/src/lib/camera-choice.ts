/**
 * Which camera this device scans with. A laptop with a webcam plugged in, or
 * a phone with several lenses, has more than one; the choice stays in this
 * browser, like the scanner's ending key.
 */
export const CAMERA_CHOICE_STORAGE_KEY = "khanect.camera.v1"

export type CameraOption = { id: string; label: string }

export function readCameraChoice(): string | null {
  try {
    return window.localStorage.getItem(CAMERA_CHOICE_STORAGE_KEY)
  } catch {
    return null
  }
}

export function writeCameraChoice(id: string | null): void {
  try {
    if (id) window.localStorage.setItem(CAMERA_CHOICE_STORAGE_KEY, id)
    else window.localStorage.removeItem(CAMERA_CHOICE_STORAGE_KEY)
  } catch {
    // The choice is a convenience; scanning never depends on storage.
  }
}

/** Sharp enough for a small label; a camera without it gives its best. */
const RESOLUTION = { width: { ideal: 1920 }, height: { ideal: 1080 } }

/**
 * Opens the chosen camera, else the one facing away from the person. A
 * choice that is gone (a webcam unplugged, or its id renewed by the browser)
 * is forgotten rather than reported as "no camera".
 */
export async function openCamera(chosen: string | null): Promise<MediaStream> {
  const open = (camera: MediaTrackConstraints) =>
    navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { ...camera, ...RESOLUTION },
    })
  if (chosen) {
    try {
      return await open({ deviceId: { exact: chosen } })
    } catch (error) {
      const gone =
        error instanceof DOMException &&
        (error.name === "OverconstrainedError" ||
          error.name === "NotFoundError")
      if (!gone) throw error
      writeCameraChoice(null)
    }
  }
  return open({ facingMode: { ideal: "environment" } })
}

/** This device's cameras, named; browsers name them only once one is open. */
export async function listCameras(): Promise<CameraOption[]> {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices()
    return devices
      .filter((device) => device.kind === "videoinput" && device.deviceId)
      .map((device, index) => ({
        id: device.deviceId,
        label: device.label || `Camera ${index + 1}`,
      }))
  } catch {
    return []
  }
}

/** Camera controls that browsers offer but the DOM types leave out. */
type CameraControls = { torch?: boolean; focusMode?: string[] }

function controlsOf(track: MediaStreamTrack): CameraControls {
  try {
    return (track.getCapabilities?.() ?? {}) as CameraControls
  } catch {
    return {}
  }
}

export function hasLight(track: MediaStreamTrack): boolean {
  return controlsOf(track).torch === true
}

export async function setLight(
  track: MediaStreamTrack,
  on: boolean
): Promise<void> {
  await track.applyConstraints({
    advanced: [{ torch: on } as MediaTrackConstraintSet],
  })
}

/** Keeps focusing as the label moves, where the camera can. */
export function keepFocusing(track: MediaStreamTrack): void {
  if (!controlsOf(track).focusMode?.includes("continuous")) return
  track
    .applyConstraints({
      advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet],
    })
    .catch(() => undefined)
}

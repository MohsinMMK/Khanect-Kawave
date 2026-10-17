import { createContext } from "react"

/**
 * Set by overlays such as `FormSheet`: a `TaskActionBar` inside them stays
 * attached to the overlay instead of floating as the phone page dock.
 */
export const TaskActionBarContainedContext = createContext(false)

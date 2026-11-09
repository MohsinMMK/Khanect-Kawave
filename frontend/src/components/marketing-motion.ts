import { useEffect, useRef, useState } from "react"

/**
 * True when the visitor asked for less motion, in the operating system or in
 * Kawave's own appearance setting (`html[data-motion="reduce"]`), or when the
 * browser cannot tell what is on screen; the illustrations then hold still.
 */
export function prefersStillMotion(): boolean {
  if (typeof window === "undefined" || !("IntersectionObserver" in window))
    return true
  return (
    document.documentElement.dataset.motion === "reduce" ||
    (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false)
  )
}

/**
 * Steps a landing illustration through `steps` states while it is on screen:
 * one state every `interval` ms, then `hold` more ticks on the last state
 * before it starts over. Off screen it stops. Under reduced motion it never
 * ticks and shows the last state, so every illustration reads finished.
 */
export function useLandingLoop<Element extends HTMLElement = HTMLDivElement>(
  steps: number,
  { interval = 1100, hold = 3 }: { interval?: number; hold?: number } = {}
) {
  const ref = useRef<Element>(null)
  // Starts on the finished state only when it will hold still, so a moving
  // picture does not flash its last state before the loop begins.
  const [position, setPosition] = useState(() =>
    prefersStillMotion() ? steps - 1 : 0
  )
  useEffect(() => {
    const node = ref.current
    if (!node || prefersStillMotion()) return
    let timer: number | undefined
    const stop = () => {
      window.clearInterval(timer)
      timer = undefined
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return stop()
        if (timer !== undefined) return
        setPosition(0)
        timer = window.setInterval(
          () => setPosition((current) => (current + 1) % (steps + hold)),
          interval
        )
      },
      { threshold: 0.35 }
    )
    observer.observe(node)
    return () => {
      observer.disconnect()
      stop()
    }
  }, [steps, interval, hold])
  return { ref, step: Math.min(position, steps - 1) }
}

/**
 * Marks an element `data-in-view` the first time a third of it is on screen,
 * so its parts can fill in once (the device screens). Reduced motion sets it
 * at once.
 */
export function useInViewOnce<Element extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<Element>(null)
  useEffect(() => {
    const node = ref.current
    if (!node) return
    if (prefersStillMotion()) {
      node.dataset.inView = ""
      return
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return
        node.dataset.inView = ""
        observer.disconnect()
      },
      { threshold: 0.35 }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return ref
}

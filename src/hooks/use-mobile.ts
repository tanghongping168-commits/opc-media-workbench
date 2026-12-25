import * as React from "react"

const MOBILE_BREAKPOINT = 768

export function useIsMobile() {
  return React.useSyncExternalStore(subscribe, getSnapshot, () => false)
}
function subscribe(listener: () => void) { const media = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`); media.addEventListener("change", listener); return () => media.removeEventListener("change", listener); }
function getSnapshot() { return window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`).matches; }


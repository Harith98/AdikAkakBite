/**
 * Small buzzes for taps and saves.
 *
 * Android: the Vibration API.
 * iPhone (iOS 18+): websites can't vibrate, but toggling a native switch
 * (<input type="checkbox" switch>) gives the system's own tick. It only works
 * during a tap, so on iPhone the tick comes when the button is pressed, not
 * when the save finishes.
 * Computers and older iPhones: quietly nothing. It's only a nicety.
 */

function vibrate(pattern: number | number[]): boolean {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') return navigator.vibrate(pattern)
  } catch {
    // Some browsers throw when vibration is blocked.
  }
  return false
}

/** The iPhone switch tick. Must run inside a tap handler to do anything. */
function iosTick() {
  try {
    if (typeof document === 'undefined') return
    const label = document.createElement('label')
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.setAttribute('switch', '')
    label.appendChild(input)
    label.style.display = 'none'
    label.setAttribute('aria-hidden', 'true')
    document.body.appendChild(label)
    label.click()
    label.remove()
  } catch {
    // Not supported: nothing happens.
  }
}

/** A light tick as a button is pressed (call it from the tap itself). */
export function tapFeedback() {
  if (!vibrate(12)) iosTick()
}

/** A double pulse when something has saved (Android; on iPhone the tap already ticked). */
export function successFeedback() {
  vibrate([14, 70, 22])
}

/** A longer buzz when a save failed. */
export function errorFeedback() {
  vibrate([40, 60, 40])
}

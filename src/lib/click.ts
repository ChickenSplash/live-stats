import { useSyncExternalStore } from 'react'

/*
 * The game's button click (ui.button.click, random/click.ogg), on every click that does
 * something: links, buttons, tabs, options. The sound is copied from the game by
 * the live-stats mod with the icon export, and played through Web Audio so it starts at once. Off
 * for a visitor who turns it off (kept in this browser), and quietly missing if the file is.
 */

const KEY = 'sounds'
// Subtle: well under the game's own level, so it doesn't startle anyone.
const VOLUME = 0.15
const PRESSABLE = 'a[href], button:not(:disabled), [role="option"], [role="tab"], summary, select'

let context: AudioContext | undefined
let sound: Promise<AudioBuffer | undefined> | undefined
let on = localStorage.getItem(KEY) !== 'off'
const listeners = new Set<() => void>()

/** Plays the click. The first one sets up the audio, which browsers only allow during a click. */
export function click() {
  if (!on) return
  context ??= new AudioContext()
  sound ??= fetch('/data/sounds/click.ogg')
    .then((response) => (response.ok ? response.arrayBuffer() : Promise.reject(new Error(String(response.status)))))
    .then((bytes) => context!.decodeAudioData(bytes))
    .catch(() => undefined)
  const audio = context
  void sound.then((buffer) => {
    if (!buffer) return
    const source = audio.createBufferSource()
    const gain = audio.createGain()
    gain.gain.value = VOLUME
    source.buffer = buffer
    source.connect(gain).connect(audio.destination)
    source.start()
  })
}

/** Listens for clicks anywhere on the page, once. */
export function listenForClicks() {
  document.addEventListener(
    'click',
    (event) => {
      if (event.target instanceof Element && event.target.closest(PRESSABLE)) click()
    },
    { capture: true },
  )
}

export function setSounds(next: boolean) {
  on = next
  localStorage.setItem(KEY, next ? 'on' : 'off')
  listeners.forEach((notify) => notify())
}

export function useSounds() {
  return useSyncExternalStore(
    (notify) => {
      listeners.add(notify)
      return () => listeners.delete(notify)
    },
    () => on,
  )
}

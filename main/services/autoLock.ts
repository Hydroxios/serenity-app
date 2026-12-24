export const lockDelays = [0, 1, 5, 15, 30, 60]

export function lockDelay(value: number) {
  return lockDelays.includes(value) ? value : 5
}

// Invalidate asynchronous reads and unlock attempts started before a lock.
let generation = 0
export const sessionGeneration = () => generation
const listeners = new Set<() => void>()
export function onSessionChange(listener: () => void) { listeners.add(listener) }
export const invalidateSession = () => {
  generation++
  for (const listener of Array.from(listeners)) listener()
}

export function monitorLock(
  power: {
    on(event: 'suspend' | 'lock-screen', handler: () => void): unknown
    getSystemIdleTime(): number
  },
  minutes: () => number,
  active: () => boolean,
  lock: () => void,
) {
  power.on('suspend', lock)
  power.on('lock-screen', lock)
  return () => {
    if (!active()) return
    const delay = lockDelay(minutes())
    if (delay && power.getSystemIdleTime() >= delay * 60) lock()
  }
}

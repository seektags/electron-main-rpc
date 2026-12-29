let firstWindowId = 0
let secondWindowId = 0
let secondEvents = 0
let firstObjectId = ''
let secondReadyResolve!: () => void
let finishResolve!: () => void
const secondReady = new Promise<void>(resolve => { secondReadyResolve = resolve })
const finish = new Promise<void>(resolve => { finishResolve = resolve })
const eventWaiters = new Map<number, () => void>()

export function setWindows(first: number, second: number) { firstWindowId = first; secondWindowId = second }
export function windows() { return { firstWindowId, secondWindowId } }
export function markSecondReady() { secondReadyResolve() }
export function waitForSecond() { return secondReady }
export function recordSecondEvent() {
  secondEvents++
  eventWaiters.get(secondEvents)?.()
}
export function waitForSecondEvents(count: number) {
  if (secondEvents >= count) return Promise.resolve()
  return new Promise<void>(resolve => eventWaiters.set(count, resolve))
}
export function setFirstObjectId(id: string) { firstObjectId = id }
export function getFirstObjectId() { return firstObjectId }
export function finishSecond() { finishResolve() }
export function waitForFinish() { return finish }

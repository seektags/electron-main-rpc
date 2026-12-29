import { publish, publishExcept, publishTo } from 'electron-main-rpc'
import * as control from '../event-control.js'

export function emitGlobal(value: number) { return publish('integration:event', { value }) }
export function emitToFirst(value: number) { return publishTo(control.windows().firstWindowId, 'integration:event', { value }) }
export function emitExceptFirst(value: number) { return publishExcept(control.windows().firstWindowId, 'integration:event', { value }) }
export function finishSecond() { control.finishSecond() }
export function getFirstObjectId() { return control.getFirstObjectId() }
export function markSecondReady() { control.markSecondReady() }
export function recordSecondEvent() { control.recordSecondEvent() }
export function setFirstObjectId(id: string) { control.setFirstObjectId(id) }
export function waitForFinish() { return control.waitForFinish() }
export function waitForSecond() { return control.waitForSecond() }
export function waitForSecondEvents(count: number) { return control.waitForSecondEvents(count) }

/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { onBeforeUnmount, ref } from 'vue'
import { LIVE_STATUS, LiveTutorSession } from './LiveTutorSession.js'
import { forkWorkerAvailable, siteOrigin } from '../platform/siteOrigin.js'

/** Visible scene rectangle of a Fabric canvas: what the tutor currently sees. */
export function visibleSceneRect(canvas) {
  if (!canvas) return null
  const [zoom, , , , tx, ty] = canvas.viewportTransform
  if (!zoom) return null
  return { left: -tx / zoom, top: -ty / zoom, width: canvas.getWidth() / zoom, height: canvas.getHeight() / zoom }
}

/** Tutor-side state for live viewing (fork feature). */
export function useLiveSession({ boardCanvasRef, desktopRuntime }) {
  const liveState = ref({ status: LIVE_STATUS.IDLE, viewers: 0, url: '', error: '' })
  // The desktop app can go live only when it was built for the fork's Worker.
  const liveAvailable = forkWorkerAvailable(desktopRuntime) && typeof WebSocket !== 'undefined'
  let session = null
  let canvas = null

  const onRender = () => session?.viewChanged()

  const attachCanvas = () => {
    const next = boardCanvasRef.value?.canvas
    if (next === canvas) return
    canvas?.off('after:render', onRender)
    canvas = next || null
    canvas?.on('after:render', onRender)
  }

  const createSession = () => {
    session = new LiveTutorSession({
      origin: siteOrigin(desktopRuntime),
      getDocument: async () => boardCanvasRef.value.captureBoardDocument(),
      getViewRect: () => visibleSceneRect(boardCanvasRef.value?.canvas),
      onStudentStroke: spec => boardCanvasRef.value.addLiveStudentStroke(spec),
      onState: state => {
        liveState.value = state
        if ([LIVE_STATUS.ENDED, LIVE_STATUS.REPLACED, LIVE_STATUS.IDLE].includes(state.status)) detach()
      },
    })
    attachCanvas()
    return session
  }

  const detach = () => {
    canvas?.off('after:render', onRender)
    canvas = null
  }

  const startLive = async () => {
    if (!liveAvailable || session?.session) return
    try { await createSession().start() }
    catch { /* the error is shown from liveState */ }
  }

  const stopLive = async () => {
    const current = session
    session = null
    detach()
    if (current) await current.stop()
    liveState.value = { status: LIVE_STATUS.IDLE, viewers: 0, url: '', error: '' }
  }

  /** Reconnect a session that was running before this tab reloaded. */
  const resumeLive = () => {
    if (!liveAvailable || session?.session) return
    const saved = LiveTutorSession.readSaved()
    if (saved) createSession().resume(saved)
  }

  const notifyLiveDocumentChanged = () => session?.documentChanged()
  const setLiveAllowDrawing = allowed => session?.setAllowDrawing(allowed)
  const sendLiveLaserPoint = point => session?.laserPoint(point)

  const onPageHide = () => session?.detach()
  // Restored from the back/forward cache: the page never reloaded, so reconnect here.
  const onPageShow = event => {
    if (!event.persisted || !session?.session) return
    attachCanvas()
    session.reattach()
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('pageshow', onPageShow)
  }
  onBeforeUnmount(() => {
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', onPageHide)
      window.removeEventListener('pageshow', onPageShow)
    }
    session?.detach()
    detach()
  })

  return { liveState, liveAvailable, startLive, stopLive, resumeLive, notifyLiveDocumentChanged, setLiveAllowDrawing, sendLiveLaserPoint }
}

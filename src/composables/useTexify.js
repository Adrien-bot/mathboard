/*
MathBoard

Copyright (C) 2026 Giacomo Bartoloni

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program.  If not, see <http://www.gnu.org/licenses/>.
*/

import { ref, watch } from 'vue'
import { ANALYTICS_EVENTS, ANALYTICS_TEXIFY_ENGINES } from '../analytics/events.js'
import { isTexifyCancellation } from '../texify/errors.js'
import { downloadFraction, TEXIFY_STATUS } from '../texify/reviewState.js'

export { TEXIFY_STATUS }

const engineMetadata = (engineId) => (
  Object.values(ANALYTICS_TEXIFY_ENGINES).includes(engineId) ? { engine: engineId } : {}
)

/**
 * Owns one Texify review at a time: region → suggestion → Accept / Retry / Edit / Cancel.
 * Board mutations stay in BoardCanvas (one history command per Accept).
 */
export function useTexify({ boardCanvasRef, selectedTool, trackEvent, texifyService, texifyCorrections = null }) {
  const texifyReview = ref(null)
  let request = null
  let abort = null
  let noticeTimer = null
  let preloaded = false

  texifyService?.onProgress(({ file, loaded, total }) => {
    if (!request || !texifyReview.value || texifyReview.value.status !== TEXIFY_STATUS.LOADING) return
    request.progress[file] = { loaded, total }
    texifyReview.value = { ...texifyReview.value, progress: downloadFraction(request.progress) }
  })

  const anchor = () => boardCanvasRef.value?.texifyClientRect?.() ?? null

  const savesCorrections = () => Boolean(texifyCorrections && texifyService?.settings?.get().saveCorrections)
  // Corrections are a local convenience: a storage failure must never disturb the board.
  const remember = (work) => { if (savesCorrections()) work().catch(() => {}) }

  const stop = () => {
    abort?.abort()
    abort = null
  }

  const close = () => {
    stop()
    clearTimeout(noticeTimer)
    request = null
    texifyReview.value = null
    boardCanvasRef.value?.clearTexifyRegion?.()
  }

  const runNext = async () => {
    if (!request) return
    stop()
    const current = request
    const controller = new AbortController()
    abort = controller
    texifyReview.value = { ...texifyReview.value, status: TEXIFY_STATUS.WORKING, failed: false, anchor: anchor() }
    boardCanvasRef.value?.setTexifyBusy?.(true)
    try {
      const candidate = await current.session.next({
        signal: controller.signal,
        onLoading: () => {
          if (request === current) {
            texifyReview.value = { ...texifyReview.value, status: TEXIFY_STATUS.LOADING, progress: null }
          }
        },
      })
      if (request !== current) return
      if (candidate) {
        current.candidate = candidate
        current.attempts += 1
        texifyReview.value = {
          status: TEXIFY_STATUS.READY,
          latex: candidate.latex,
          engineId: candidate.engineId,
          attempt: current.attempts,
          canRetry: current.session.remaining > 0,
          anchor: anchor(),
        }
      } else {
        trackEvent(ANALYTICS_EVENTS.TEXIFY_FAILED)
        texifyReview.value = {
          ...texifyReview.value,
          status: current.attempts ? TEXIFY_STATUS.EXHAUSTED : TEXIFY_STATUS.ERROR,
          latex: current.candidate?.latex ?? null,
          engineId: current.candidate?.engineId ?? null,
          canRetry: false,
          message: current.attempts ? 'No other suggestion.' : 'No formula recognized here.',
          anchor: anchor(),
        }
      }
    } catch (error) {
      if (isTexifyCancellation(error) || request !== current) return
      trackEvent(ANALYTICS_EVENTS.TEXIFY_FAILED)
      texifyReview.value = {
        ...texifyReview.value,
        status: TEXIFY_STATUS.ERROR,
        canRetry: current.session.remaining > 0,
        message: error?.message || 'Recognition failed.',
        anchor: anchor(),
      }
    } finally {
      if (abort === controller) abort = null
      if (request === current) boardCanvasRef.value?.setTexifyBusy?.(false)
    }
  }

  const onTexifyRegion = ({ ids, strokes, bounds }) => {
    if (!texifyService) return
    stop()
    clearTimeout(noticeTimer)
    request = {
      ids, bounds, strokes, attempts: 0, candidate: null, progress: {},
      session: texifyService.createSession({ strokes, bounds }),
    }
    texifyReview.value = { status: TEXIFY_STATUS.WORKING, anchor: anchor() }
    runNext()
  }

  const onTexifyEmpty = () => {
    close()
    texifyReview.value = { status: TEXIFY_STATUS.EMPTY_REGION, message: 'No handwriting in this area.', anchor: null }
    noticeTimer = setTimeout(() => {
      if (texifyReview.value?.status === TEXIFY_STATUS.EMPTY_REGION) texifyReview.value = null
    }, 2500)
  }

  const acceptLatex = async (latex) => {
    const current = request
    if (!current || !latex) return false
    const engineId = current.candidate?.engineId
    let formulaId = null
    let failure = null
    try {
      formulaId = await boardCanvasRef.value?.acceptTexify({ ids: current.ids, latex, bounds: current.bounds })
    } catch (error) {
      failure = error
    }
    if (!formulaId) {
      // Keep the review open with the LaTeX that failed, so it can be edited or accepted again.
      if (request === current) {
        texifyReview.value = {
          ...texifyReview.value,
          status: TEXIFY_STATUS.READY,
          latex,
          editing: false,
          failed: true,
          message: failure?.message || 'The formula could not be placed. Try again.',
          anchor: anchor(),
        }
      }
      return false
    }
    if (request === current) close()
    trackEvent(ANALYTICS_EVENTS.TEXIFY_ACCEPTED, engineMetadata(engineId))
    remember(() => texifyCorrections.recordAccepted({
      formulaId, strokes: current.strokes, recognizedLatex: current.candidate?.latex, latex, engineId,
    }))
    return true
  }

  const acceptTexify = () => acceptLatex(texifyReview.value?.latex)

  const retryTexify = () => {
    if (!request || !texifyReview.value?.canRetry) return
    trackEvent(ANALYTICS_EVENTS.TEXIFY_RETRIED, engineMetadata(request.candidate?.engineId))
    runNext()
  }

  const cancelTexify = () => {
    if (!request && !texifyReview.value) return
    if (request) trackEvent(ANALYTICS_EVENTS.TEXIFY_CANCELLED)
    close()
  }

  /** Hands the current suggestion to the Formula editor; its Insert accepts it. */
  const editTexify = () => {
    if (!request) return null
    stop()
    const latex = texifyReview.value?.latex ?? ''
    texifyReview.value = { ...texifyReview.value, editing: true }
    return latex
  }

  /** A later edit of a Texify formula replaces its stored LaTeX, so only the final version is kept. */
  const noteFormulaEdited = (formulaId, latex) => {
    remember(() => texifyCorrections.recordEdit(formulaId, latex))
  }

  const isEditingTexify = () => Boolean(request && texifyReview.value?.editing)

  const resumeTexifyReview = () => {
    if (texifyReview.value?.editing) texifyReview.value = { ...texifyReview.value, editing: false, anchor: anchor() }
  }

  /** Enter accepts and Escape cancels while a review is open; other shortcuts wait. */
  const handleTexifyKeyDown = (event) => {
    const review = texifyReview.value
    if (!review || review.status === TEXIFY_STATUS.EMPTY_REGION || review.editing) return false
    if (event.key === 'Escape') {
      event.preventDefault()
      cancelTexify()
      return true
    }
    if (event.key === 'Enter' && review.status === TEXIFY_STATUS.READY) {
      if (event.target?.closest?.('button, input, textarea, select, details')) return false
      event.preventDefault()
      acceptTexify()
      return true
    }
    if (event.target?.closest?.('.texify-review')) return false
    // Keep tool letters (R, C, …) from changing tools under an open review.
    return !(event.ctrlKey || event.metaKey)
  }

  watch(selectedTool, (tool, previous) => {
    if (tool === 'texify' && !preloaded) {
      preloaded = true
      texifyService?.preload()
    }
    if (previous === 'texify' && tool !== 'texify' && !isEditingTexify()) cancelTexify()
  })

  return {
    texifyReview,
    onTexifyRegion,
    onTexifyEmpty,
    acceptTexify,
    acceptLatex,
    noteFormulaEdited,
    retryTexify,
    cancelTexify,
    editTexify,
    isEditingTexify,
    resumeTexifyReview,
    handleTexifyKeyDown,
  }
}

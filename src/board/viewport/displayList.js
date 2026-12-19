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
along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/


/**
 * Records how a Fabric object draws itself as a flat list of 2D-context calls
 * ("display list"), so the drawing can be replayed elsewhere: in a worker on
 * an OffscreenCanvas, without Fabric. Replaying the same calls with the same
 * arguments gives the same pixels as drawing the object directly.
 *
 * Only plain vector drawing can be recorded: anything that needs an object
 * argument or a return value (images, gradients, patterns, text measuring,
 * fillText with page fonts...) makes recordObject() return null, and the
 * caller draws that object on the main thread as before. Objects whose
 * drawing depends on the zoom (shadows, strokeUniform) are not recorded.
 *
 * Format: [op, ...args, op, ...args] with op = OPS index; property sets are
 * SET, propertyIndex, value. Numbers and strings only.
 */

export const METHODS = [
  'save', 'restore', 'transform', 'setTransform', 'translate', 'scale', 'rotate',
  'beginPath', 'closePath', 'moveTo', 'lineTo', 'bezierCurveTo', 'quadraticCurveTo',
  'arc', 'arcTo', 'ellipse', 'rect', 'roundRect', 'fill', 'stroke', 'clip',
  'fillRect', 'strokeRect', 'clearRect', 'setLineDash', 'resetTransform',
]
export const PROPS = [
  'globalAlpha', 'globalCompositeOperation', 'lineWidth', 'lineCap', 'lineJoin', 'miterLimit',
  'lineDashOffset', 'strokeStyle', 'fillStyle', 'shadowColor', 'shadowBlur', 'shadowOffsetX',
  'shadowOffsetY', 'imageSmoothingEnabled', 'filter', 'font', 'textAlign', 'textBaseline', 'direction',
]
export const SET = METHODS.length // op code for property sets
const METHOD_INDEX = new Map(METHODS.map((name, i) => [name, i]))
const PROP_INDEX = new Map(PROPS.map((name, i) => [name, i]))

const DEFAULTS = {
  globalAlpha: 1, globalCompositeOperation: 'source-over', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter',
  miterLimit: 10, lineDashOffset: 0, strokeStyle: '#000000', fillStyle: '#000000', shadowColor: 'rgba(0, 0, 0, 0)',
  shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0, imageSmoothingEnabled: true, filter: 'none',
  font: '10px sans-serif', textAlign: 'start', textBaseline: 'alphabetic', direction: 'inherit',
}

class Unrecordable extends Error {}

const plain = (value) => typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean' || value === undefined

/** A stand-in 2D context that records the calls made on it. */
export function createRecorder() {
  const list = []
  let state = { ...DEFAULTS }
  const stack = []
  let dash = []
  const target = {}
  const proxy = new Proxy(target, {
    get(_, name) {
      if (name === 'getLineDash') return () => dash.slice()
      if (typeof name === 'string' && METHOD_INDEX.has(name)) {
        const op = METHOD_INDEX.get(name)
        return (...args) => {
          if (name === 'setLineDash') {
            const values = Array.from(args[0] || [], Number)
            if (values.some((v) => !Number.isFinite(v))) throw new Unrecordable(name)
            dash = values
            list.push(op, values.length, ...values)
            return
          }
          // fill('evenodd') is fine; fill(path2D) is not.
          for (const a of args) if (!plain(a)) throw new Unrecordable(name)
          if (name === 'save') { stack.push({ state: { ...state }, dash }) }
          if (name === 'restore') { const top = stack.pop(); if (top) { state = top.state; dash = top.dash } }
          list.push(op, args.length, ...args.map((a) => (a === undefined ? null : a)))
        }
      }
      if (typeof name === 'string' && PROP_INDEX.has(name)) return state[name]
      // Anything else (canvas, drawImage, createPattern, fillText...) can't be replayed.
      throw new Unrecordable(String(name))
    },
    set(_, name, value) {
      if (typeof name !== 'string' || !PROP_INDEX.has(name) || !plain(value)) throw new Unrecordable(String(name))
      state[name] = value
      list.push(SET, PROP_INDEX.get(name), value)
      return true
    },
    has(_, name) { return METHOD_INDEX.has(name) || PROP_INDEX.has(name) },
  })
  return { ctx: proxy, list }
}

/** Replays a display list on a real 2D context. */
export function replay(ctx, list) {
  let k = 0
  while (k < list.length) {
    const op = list[k++]
    if (op === SET) {
      const prop = PROPS[list[k++]]
      ctx[prop] = list[k++]
      continue
    }
    const n = list[k++]
    const name = METHODS[op]
    if (name === 'setLineDash') {
      ctx.setLineDash(list.slice(k, k + n))
    } else {
      switch (n) {
        case 0: ctx[name](); break
        case 1: ctx[name](list[k]); break
        case 2: ctx[name](list[k], list[k + 1]); break
        case 4: ctx[name](list[k], list[k + 1], list[k + 2], list[k + 3]); break
        case 6: ctx[name](list[k], list[k + 1], list[k + 2], list[k + 3], list[k + 4], list[k + 5]); break
        default: ctx[name](...list.slice(k, k + n).map((a) => (a === null ? undefined : a)))
      }
    }
    k += n
  }
}

/** Objects whose drawing depends on the zoom or needs page resources. */
function zoomDependent(object) {
  const shadow = object.shadow
  // Pen strokes carry an empty shadow (no blur, no offset): that one is fine.
  if (shadow && (shadow.blur || shadow.offsetX || shadow.offsetY)) return true
  if (object.strokeUniform || object.clipPath || object.filters?.length) return true
  const children = typeof object.getObjects === 'function' ? object.getObjects() : null
  return children ? children.some(zoomDependent) : false
}

/**
 * Display list of `object.render()`, or null if it can't be replayed.
 * Fabric's per-object cache is bypassed while recording (the cache is only a
 * bitmap of the same vector drawing).
 */
export function recordObject(object) {
  if (!object || typeof object.render !== 'function' || zoomDependent(object)) return null
  const { ctx, list } = createRecorder()
  const touched = []
  const noCache = (o) => {
    touched.push([o, o.objectCaching])
    o.objectCaching = false
    if (typeof o.getObjects === 'function') o.getObjects().forEach(noCache)
  }
  noCache(object)
  const canvas = object.canvas
  const skip = canvas?.skipOffscreen
  if (canvas) canvas.skipOffscreen = false
  try {
    object.render(ctx)
    return list
  } catch (error) {
    if (error instanceof Unrecordable) return null
    throw error
  } finally {
    if (canvas) canvas.skipOffscreen = skip
    for (const [o, caching] of touched) o.objectCaching = caching
  }
}

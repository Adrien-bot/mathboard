import test from 'node:test'
import assert from 'node:assert/strict'
import { Path, Rect, Shadow } from 'fabric'
import { recordObject, replay, createRecorder } from '../src/board/viewport/displayList.js'

function calls(list) {
  const out = []
  const ctx = new Proxy({}, {
    get: (_, name) => (...args) => out.push([name, ...args]),
    set: (_, name, value) => { out.push(['=' + name, value]); return true },
  })
  replay(ctx, list)
  return out
}

test('a pen stroke records and replays the same canvas calls Fabric makes', () => {
  const stroke = new Path('M 0 0 Q 10 10 20 0 L 30 5', {
    stroke: '#123', strokeWidth: 3, fill: null, objectCaching: false, opacity: 0.5, strokeLineCap: 'round',
    shadow: new Shadow({ color: '#000', blur: 0, offsetX: 0, offsetY: 0 }),
  })
  const list = recordObject(stroke)
  assert.ok(Array.isArray(list))
  const direct = []
  const ctx = new Proxy({ globalAlpha: 1 }, {
    get: (t, name) => (name in t ? t[name] : (...args) => direct.push([name, ...args])),
    set: (t, name, value) => { if (name === 'globalAlpha') t.globalAlpha = value; direct.push(['=' + name, value]); return true },
  })
  stroke.render(ctx)
  assert.deepEqual(calls(list), direct)
  assert.ok(direct.some(([name]) => name === 'quadraticCurveTo'))
})

test('shapes record without their bitmap cache; zoom-dependent or bitmap drawing does not', () => {
  const rect = new Rect({ width: 10, height: 10, fill: 'red' })
  assert.ok(recordObject(rect).length > 0)
  assert.equal(rect.objectCaching, true, 'cache setting restored')
  assert.equal(recordObject(new Rect({ width: 10, height: 10, shadow: new Shadow({ blur: 4 }) })), null)
  assert.equal(recordObject(new Rect({ width: 10, height: 10, strokeUniform: true })), null)
  assert.equal(recordObject({ render(ctx) { ctx.drawImage({}, 0, 0) } }), null)
  assert.equal(recordObject({ render(ctx) { ctx.fillStyle = {} } }), null, 'gradients and patterns')
})

test('the recorder tracks state through save and restore', () => {
  const { ctx, list } = createRecorder()
  ctx.globalAlpha *= 0.5
  ctx.save()
  ctx.globalAlpha *= 0.5
  assert.equal(ctx.globalAlpha, 0.25)
  ctx.restore()
  assert.equal(ctx.globalAlpha, 0.5)
  ctx.setLineDash([2, 3])
  assert.deepEqual(ctx.getLineDash(), [2, 3])
  assert.deepEqual(calls(list).map(([n]) => n), ['=globalAlpha', 'save', '=globalAlpha', 'restore', 'setLineDash'])
})

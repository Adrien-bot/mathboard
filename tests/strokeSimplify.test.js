import test from 'node:test'
import assert from 'node:assert/strict'
import { simplifyStrokePoints, roundPathData, installStrokeSimplification } from '../src/board/objects/strokeSimplify.js'

function distToPolyline(p, line) {
  let best = Infinity
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i]
    const dx = b.x - a.x, dy = b.y - a.y
    const t = dx || dy ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy))) : 0
    best = Math.min(best, Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t)))
  }
  return best
}

test('straight runs collapse to their end points', () => {
  const pts = Array.from({ length: 50 }, (_, i) => ({ x: i * 2, y: i }))
  assert.deepEqual(simplifyStrokePoints(pts, 0.35), [pts[0], pts[49]])
})

test('handwriting keeps its shape within the tolerance and drops most points', () => {
  const pts = Array.from({ length: 240 }, (_, i) => {
    const t = i / 239
    return { x: 100 + t * 160 + Math.sin(t * 9) * 3, y: 200 + Math.sin(t * 6.28 * 2.3) * 18 + Math.sin(i * 1.7) * 0.05 }
  })
  const out = simplifyStrokePoints(pts, 0.35)
  assert.ok(out.length < pts.length / 2, `kept ${out.length} of ${pts.length}`)
  assert.equal(out[0], pts[0])
  assert.equal(out[out.length - 1], pts[pts.length - 1])
  for (const p of pts) assert.ok(distToPolyline(p, out) <= 0.35 + 1e-9)
})

test('short strokes and dots are unchanged', () => {
  const two = [{ x: 1, y: 1 }, { x: 1, y: 1 }]
  assert.equal(simplifyStrokePoints(two, 0.35), two)
  const dot = [{ x: 5, y: 5 }, { x: 5, y: 5 }, { x: 5, y: 5 }]
  assert.equal(simplifyStrokePoints(dot, 0.35).length, 2)
})

test('path numbers are rounded, commands kept', () => {
  assert.deepEqual(roundPathData([['M', 1.23456, 2.005], ['Q', 3.333, 4, 5.5555, -0.0049]]),
    [['M', 1.23, 2.01], ['Q', 3.33, 4, 5.56, -0]])
})

test('the brush hook simplifies by screen pixels at the current zoom', () => {
  let seen = null
  const brush = {
    canvas: { getZoom: () => 4 },
    convertPointsToSVGPath(points) { seen = points; return [['M', points[0].x + 0.123456, points[0].y]] },
  }
  installStrokeSimplification(brush)
  // 0.2 scene units = 0.8 screen px at zoom 4: kept.
  const pts = [{ x: 0, y: 0 }, { x: 5, y: 0.2 }, { x: 10, y: 0 }]
  assert.deepEqual(brush.convertPointsToSVGPath(pts), [['M', 0.12, 0]])
  assert.equal(seen.length, 3)
  // 0.05 scene units = 0.2 screen px: dropped.
  brush.convertPointsToSVGPath([{ x: 0, y: 0 }, { x: 5, y: 0.05 }, { x: 10, y: 0 }])
  assert.equal(seen.length, 2)
})

/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import test from 'node:test'
import assert from 'node:assert/strict'
import { installFabricDomStub } from './helpers/fabric-dom-stub.js'

installFabricDomStub()

const { Group } = await import('fabric')
const { BoardImage, buildImageObject, setImageLocked } = await import('../src/images/BoardImage.js')
const { IMAGE_LIMITS, fitImageScale, isStoredImageSrc, validateImageSpec } = await import('../src/images/imageSpec.js')
const {
  ENCODE_STEPS, PictureImportError, assertPictureFile, classifyPictureFile, encodePictureForBoard,
  filesFromDataTransfer, pickPictureFile, preparedSize,
} = await import('../src/images/preparePicture.js')
const { materializeBoardObject } = await import('../src/board/objects/materialize.js')
const { readSemanticBoardObject, toBoardDocumentNode } = await import('../src/board/objects/serialize.js')
const { BoardKindRegistry } = await import('../src/board/BoardKindRegistry.js')
const { IMAGE_CAPABILITIES } = await import('../src/board/capabilities.js')
const {
  BOARD_DOCUMENT_IMAGE_VERSION, boardDocumentVersionForObjects, validateBoardDocument,
} = await import('../src/board/persistence/schema.js')
const { selectionMeta } = await import('../src/config/selectionActions.js')
const { applySnapshot, snapshotObject } = await import('../src/history/commandLog.js')
const { applyBoardPatch, diffBoardDocuments, indexBoardDocument } = await import('../src/live/liveDiff.js')
const { stampDocumentFromObjects } = await import('../src/stamps/serialize.js')
const { validateCreateSpec } = await import('../src/board/objects/validateCreateSpec.js')

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const fakeLoad = async () => ({ width: 40, height: 30, naturalWidth: 40, naturalHeight: 30, tagName: 'IMG' })

function pictureNode(extra = {}) {
  return { id: 'pic1', type: 'image', src: PNG, width: 40, height: 30, left: 100, top: 80, scaleX: 2, scaleY: 2, ...extra }
}

function boardDoc(objects, version = BOARD_DOCUMENT_IMAGE_VERSION) {
  return { format: 'mathboard-board', version, title: 'Lesson', objects }
}

test('stored picture data must be a base64 PNG, JPEG or WebP data URL', () => {
  assert.equal(isStoredImageSrc(PNG), true)
  assert.equal(isStoredImageSrc('data:image/jpeg;base64,AAAA'), true)
  assert.equal(isStoredImageSrc('data:image/svg+xml;base64,AAAA'), false)
  assert.equal(isStoredImageSrc('https://example.com/a.png'), false)
  assert.equal(isStoredImageSrc('data:image/png;base64,AAA'), false)
  assert.equal(isStoredImageSrc(`data:image/png;base64,${'A'.repeat(IMAGE_LIMITS.maxSrcLength)}`), false)
  assert.throws(() => validateImageSpec(pictureNode({ width: 0 })), /size/)
  assert.throws(() => validateImageSpec(pictureNode({ locked: 'yes' })), /lock/)
  assert.doesNotThrow(() => validateImageSpec(pictureNode({ locked: true })))
})

test('documents with a picture are version 4 and older versions reject them', () => {
  assert.equal(boardDocumentVersionForObjects([pictureNode()]), 4)
  assert.equal(boardDocumentVersionForObjects([{ id: 'g', type: 'group', objects: [pictureNode()] }]), 4)
  assert.doesNotThrow(() => validateBoardDocument(boardDoc([pictureNode()])))
  assert.throws(() => validateBoardDocument(boardDoc([pictureNode()], 3)), /Pictures require BoardDocument v4/)
  assert.throws(() => validateBoardDocument(boardDoc([pictureNode({ src: 'javascript:alert(1)' })])), /PNG, JPEG or WebP/)
})

test('a picture round-trips through materialize and serialize with its lock', async () => {
  const object = await materializeBoardObject(pictureNode({ locked: true, opacity: 0.5 }), {
    buildFormula: async () => null, restoreIds: true, loadImage: fakeLoad,
  })
  assert.ok(object instanceof BoardImage)
  assert.equal(new BoardKindRegistry().kindOf(object), 'image')
  assert.deepEqual(new BoardKindRegistry().capabilitiesOf(object), IMAGE_CAPABILITIES)
  const node = toBoardDocumentNode(readSemanticBoardObject(object))
  assert.deepEqual(
    { id: node.id, type: node.type, src: node.src, width: node.width, height: node.height, locked: node.locked, opacity: node.opacity },
    { id: 'pic1', type: 'image', src: PNG, width: 40, height: 30, locked: true, opacity: 0.5 },
  )
  assert.equal(node.left, 100)
  assert.equal(node.scaleX, 2)
  // No ink: Fabric's paint defaults stay out of the document.
  for (const key of ['fill', 'stroke', 'strokeWidth']) assert.equal(key in node, false, key)
  assert.doesNotThrow(() => validateBoardDocument(boardDoc([node])))
})

test('locking pins the picture whatever the tools do to selectability', async () => {
  const object = await buildImageObject(pictureNode(), { loadImage: fakeLoad })
  assert.equal(object.selectable, true)
  setImageLocked(object, true)
  assert.equal(object.selectable, false)
  assert.equal(object.lockMovementX && object.lockMovementY && object.lockScalingX && object.lockRotation, true)
  assert.equal(object.hasControls, false)
  // The Select tool switches every object back to selectable; a locked picture stays out.
  object.selectable = true
  assert.equal(object.selectable, false)
  setImageLocked(object, false)
  assert.equal(object.selectable, true)
  assert.equal(object.lockMovementX, false)
  assert.equal(object.hasControls, true)
  // The pen turns selection off; unlocking does not turn it back on.
  object.selectable = false
  assert.equal(object.selectable, false)
})

test('lock and unlock replay as history snapshots; moves keep only placement', async () => {
  const object = await buildImageObject(pictureNode(), { loadImage: fakeLoad })
  applySnapshot(object, { mathboardLocked: true })
  assert.equal(object.selectable, false)
  applySnapshot(object, { mathboardLocked: false })
  assert.equal(object.selectable, true)
  const snapshot = snapshotObject(object)
  assert.deepEqual(Object.keys(snapshot).sort(),
    ['angle', 'flipX', 'flipY', 'height', 'left', 'opacity', 'originX', 'originY', 'scaleX', 'scaleY', 'skewX', 'skewY', 'top', 'width'])
})

test('the selection panel offers Lock, and only Unlock or Delete once locked', async () => {
  const object = await buildImageObject(pictureNode(), { loadImage: fakeLoad })
  assert.deepEqual(selectionMeta(object).actions, ['image-lock', 'duplicate', 'delete'])
  setImageLocked(object, true)
  assert.deepEqual(selectionMeta(object).actions, ['image-unlock', 'delete'])
})

test('a duplicated picture keeps its pixels and lock', async () => {
  const object = await buildImageObject(pictureNode({ locked: true }), { loadImage: fakeLoad })
  const data = object.toObject()
  assert.equal(data.mathboardImageSrc, PNG)
  assert.equal(data.mathboardLocked, true)
})

test('pictures cannot go into a selection (stamp) link', async () => {
  const object = await buildImageObject(pictureNode(), { loadImage: fakeLoad })
  assert.throws(() => stampDocumentFromObjects([object]), /Pictures cannot go into a selection link/)
  const group = new Group([object])
  assert.throws(() => stampDocumentFromObjects([group]), /Pictures cannot go into a selection link/)
})

test('agents cannot create pictures through the public create contract', () => {
  assert.throws(() => validateCreateSpec(pictureNode()))
})

test('live patches move a picture without resending its pixels', () => {
  const before = boardDoc([pictureNode(), { id: 'p2', type: 'path', path: [['M', 0, 0], ['L', 1, 1]] }])
  const moved = boardDoc([pictureNode({ left: 300 }), before.objects[1]])
  const { patch } = diffBoardDocuments(indexBoardDocument(before), moved)
  assert.equal(patch.upserts.length, 1)
  assert.equal(patch.upserts[0].keepSrc, true)
  assert.equal('src' in patch.upserts[0], false)
  assert.ok(JSON.stringify(patch).length < 300)

  const viewer = { ids: before.objects.map((node) => node.id), nodes: new Map(before.objects.map((node) => [node.id, node])) }
  const next = applyBoardPatch(viewer, patch)
  assert.deepEqual(next.nodes.get('pic1'), pictureNode({ left: 300 }))
  assert.deepEqual(next.changed, ['pic1'])

  // New pixels (a different picture under the same id) travel in full.
  const replaced = boardDoc([pictureNode({ src: 'data:image/jpeg;base64,AAAA' }), before.objects[1]])
  assert.equal(diffBoardDocuments(indexBoardDocument(before), replaced).patch.upserts[0].src, 'data:image/jpeg;base64,AAAA')
  // A viewer that never saw the picture can't apply a pixel-less patch: it reloads instead.
  assert.throws(() => applyBoardPatch({ ids: [], nodes: new Map() }, patch), /picture/)
})

test('files are classified by type, then by name', () => {
  assert.equal(classifyPictureFile({ type: 'image/png', name: 'a' }), 'image')
  assert.equal(classifyPictureFile({ type: 'image/jpeg', name: 'a' }), 'image')
  assert.equal(classifyPictureFile({ type: 'application/pdf', name: 'a' }), 'pdf')
  assert.equal(classifyPictureFile({ type: '', name: 'Scan.PDF' }), 'pdf')
  assert.equal(classifyPictureFile({ type: '', name: 'photo.JPG' }), 'image')
  assert.equal(classifyPictureFile({ type: 'image/gif', name: 'a.gif' }), null)
  assert.equal(classifyPictureFile({ type: 'image/heic', name: 'a.heic' }), null)
  assert.equal(pickPictureFile([{ type: 'text/plain', name: 'a.txt' }, { type: 'image/png', name: 'b.png' }]).name, 'b.png')
  assert.deepEqual(filesFromDataTransfer({ files: [], items: [{ kind: 'string' }, { kind: 'file', getAsFile: () => 'shot' }] }), ['shot'])
})

test('unsupported, empty and too big files get a message for the person', () => {
  assert.throws(() => assertPictureFile({ type: 'text/plain', name: 'a.txt', size: 3 }), /Only PNG, JPEG or WebP pictures and PDF files/)
  assert.throws(() => assertPictureFile({ type: 'application/json', name: 'lesson.mathboard', size: 3 }), /board file/)
  assert.throws(() => assertPictureFile({ type: 'image/png', name: 'a.png', size: 0 }), /empty/)
  assert.throws(() => assertPictureFile({ type: 'image/png', name: 'a.png', size: 30 * 1024 * 1024 }), /too big \(30 MB\)\. The limit is 25 MB/)
  assert.throws(() => assertPictureFile({ type: 'application/pdf', name: 'a.pdf', size: 60 * 1024 * 1024 }), /PDF is too big/)
  assert.equal(assertPictureFile({ type: 'application/pdf', name: 'a.pdf', size: 10 }), 'pdf')
})

test('pictures are shrunk to 2000 px on the longest side, never enlarged', () => {
  assert.deepEqual(preparedSize(4000, 3000), { width: 2000, height: 1500 })
  assert.deepEqual(preparedSize(1000, 5000), { width: 400, height: 2000 })
  assert.deepEqual(preparedSize(800, 600), { width: 800, height: 600 })
})

test('a new picture fills at most 80% of the view and is enlarged at most 1.5x', () => {
  assert.equal(fitImageScale({ width: 2000, height: 1000 }, { viewWidth: 1000, viewHeight: 1000 }), 0.4)
  assert.equal(fitImageScale({ width: 100, height: 100 }, { viewWidth: 1000, viewHeight: 1000 }), 1.5)
})

function fakeCanvasFactory({ sizes, alpha = 255 }) {
  const calls = []
  const create = (width, height) => ({
    width, height,
    getContext: () => ({
      drawImage() {}, fillRect() {}, set fillStyle(v) { void v },
      getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(alpha) }),
    }),
    toDataURL(type, quality) {
      calls.push({ type, quality, width })
      const length = sizes({ type, quality, width })
      return `data:${type};base64,${'A'.repeat(Math.max(4, length - type.length - 13))}`
    },
  })
  return { create, calls }
}

test('encoding steps down quality, then size, until the picture fits', () => {
  const { create, calls } = fakeCanvasFactory({
    sizes: ({ width }) => (width > 1300 ? 2_000_000 : 900_000),
  })
  const result = encodePictureForBoard({}, 4000, 3000, { createCanvasImpl: create })
  assert.equal(result.width, 1280)
  assert.ok(result.src.startsWith('data:image/jpeg'))
  assert.deepEqual(calls.map((call) => call.width), ENCODE_STEPS.slice(0, 4).map((step) => preparedSize(4000, 3000, step.maxSide).width))
})

test('a transparent picture stays PNG while it fits, and PDF pages keep the smaller of PNG and JPEG', () => {
  const transparent = fakeCanvasFactory({ alpha: 0, sizes: ({ type }) => (type === 'image/png' ? 200_000 : 100_000) })
  assert.ok(encodePictureForBoard({}, 400, 300, { mayBeTransparent: true, createCanvasImpl: transparent.create }).src.startsWith('data:image/png'))
  // Fully opaque "transparent-capable" files become JPEG like photos.
  const opaque = fakeCanvasFactory({ alpha: 255, sizes: () => 100_000 })
  assert.ok(encodePictureForBoard({}, 400, 300, { mayBeTransparent: true, createCanvasImpl: opaque.create }).src.startsWith('data:image/jpeg'))
  const page = fakeCanvasFactory({ sizes: ({ type }) => (type === 'image/png' ? 80_000 : 300_000) })
  assert.ok(encodePictureForBoard({}, 1500, 2000, { preferSharp: true, createCanvasImpl: page.create }).src.startsWith('data:image/png'))
  const hopeless = fakeCanvasFactory({ sizes: () => 5_000_000 })
  assert.throws(() => encodePictureForBoard({}, 4000, 3000, { createCanvasImpl: hopeless.create }), PictureImportError)
})

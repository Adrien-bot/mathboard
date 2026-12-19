import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BOARD_DOCUMENT_FORMAT,
  BOARD_DOCUMENT_VERSION,
  BOARD_DOCUMENT_ERROR_CODES,
  BoardDocumentError,
  createEmptyBoardDocument,
  validateBoardDocument,
  boardDocumentByteLength,
  BOARD_DOCUMENT_MAX_BYTES,
} from '../src/board/persistence/schema.js'

test('document paths reject non-numeric coordinates and invalid SVG commands', () => {
  const malformed = [
    { path: [['M', 64, '532']], field: 'objects[0].path[0][2]' },
    { path: [['M', 0, 0], ['C', 1, 2]], field: 'objects[0].path[1]' },
    { path: [['M', 0, 0], ['A', 10, 10, 0, 0, 2, 10, 10]], field: 'objects[0].path[1][5]' },
  ]
  for (const { path, field } of malformed) {
    assert.throws(
      () => validateBoardDocument({
        ...createEmptyBoardDocument(),
        objects: [{ id: 'mbobj_path', type: 'path', path }],
      }),
      (error) => error instanceof BoardDocumentError
        && error.code === BOARD_DOCUMENT_ERROR_CODES.INVALID
        && error.message.includes(field),
    )
  }
  const valid = {
    ...createEmptyBoardDocument(),
    objects: [{ id: 'mbobj_path', type: 'path',
      path: [['M', 0, 0], ['A', 10, 10, 0, 0, 1, 20, 20], ['Z']] }],
  }
  assert.equal(validateBoardDocument(valid), valid)
})

test('empty board is valid', () => {
  const doc = createEmptyBoardDocument()
  assert.equal(doc.format, BOARD_DOCUMENT_FORMAT)
  assert.equal(doc.version, BOARD_DOCUMENT_VERSION)
  assert.deepEqual(validateBoardDocument(doc).objects, [])
})

test('duplicate ids rejected across nesting', () => {
  assert.throws(
    () => validateBoardDocument({
      format: BOARD_DOCUMENT_FORMAT,
      version: BOARD_DOCUMENT_VERSION,
      title: 't',
      objects: [
        {
          id: 'mbobj_same',
          type: 'group',
          objects: [{ id: 'mbobj_same', type: 'rect', width: 1, height: 1 }],
        },
      ],
    }),
    (error) => error instanceof BoardDocumentError
      && error.code === BOARD_DOCUMENT_ERROR_CODES.DUPLICATE_ID,
  )
})

test('unsupported version rejected', () => {
  assert.throws(
    () => validateBoardDocument({
      format: BOARD_DOCUMENT_FORMAT,
      version: 99,
      title: 't',
      objects: [],
    }),
    (error) => error instanceof BoardDocumentError
      && error.code === BOARD_DOCUMENT_ERROR_CODES.UNSUPPORTED_VERSION,
  )
})

test('unknown type rejected', () => {
  assert.throws(
    () => validateBoardDocument({
      format: BOARD_DOCUMENT_FORMAT,
      version: BOARD_DOCUMENT_VERSION,
      title: 't',
      objects: [{ id: 'mbobj_1', type: 'widget' }],
    }),
    (error) => error instanceof BoardDocumentError
      && error.code === BOARD_DOCUMENT_ERROR_CODES.UNKNOWN_TYPE,
  )
})

test('cached document size equals the full JSON size and follows changes', () => {
  const cache = new WeakMap()
  const stroke = [['M', 1.5, 2.25], ['Q', 3, 4, 5.125, 6], ['L', 7, 8]]
  const doc = {
    ...createEmptyBoardDocument('Tableau é ∑'),
    objects: [
      { id: 'mbobj_a', type: 'path', path: stroke, stroke: '#123456', left: 4, top: 5 },
      { id: 'mbobj_b', type: 'text', text: 'x² ≤ 1', left: 1, top: 2 },
      { id: 'mbobj_c', type: 'path', path: [['M', 0, 0], ['L', 1, 1]] },
    ],
  }
  const full = () => new TextEncoder().encode(JSON.stringify(doc)).length
  assert.equal(boardDocumentByteLength(doc, cache), full())
  assert.equal(boardDocumentByteLength(doc, cache), full())
  // Properties other than the points are always measured again.
  doc.objects[0].left = 123456.789
  doc.objects[0].mathboardInkMode = 'fixed'
  assert.equal(boardDocumentByteLength(doc, cache), full())
  // A point array that grew is measured again.
  stroke.push(['L', 90, 91])
  assert.equal(boardDocumentByteLength(doc, cache), full())
  assert.equal(boardDocumentByteLength({ ...doc, objects: [] }, cache), new TextEncoder().encode(JSON.stringify({ ...doc, objects: [] })).length)
})

test('path cache skips re-checking points but still rejects new bad strokes and oversized boards', () => {
  const pathCache = new WeakMap()
  const good = [['M', 0, 0], ['L', 1, 1]]
  const doc = { ...createEmptyBoardDocument(), objects: [{ id: 'mbobj_g', type: 'path', path: good }] }
  assert.equal(validateBoardDocument(doc, { pathCache }), doc)
  assert.equal(pathCache.get(good).valid, true)
  const bad = { ...createEmptyBoardDocument(), objects: [...doc.objects, { id: 'mbobj_b', type: 'path', path: [['M', 0, 'x']] }] }
  assert.throws(() => validateBoardDocument(bad, { pathCache }), (e) => e.code === BOARD_DOCUMENT_ERROR_CODES.INVALID)
  const dup = { ...createEmptyBoardDocument(), objects: [doc.objects[0], { ...doc.objects[0] }] }
  assert.throws(() => validateBoardDocument(dup, { pathCache }), (e) => e.code === BOARD_DOCUMENT_ERROR_CODES.DUPLICATE_ID)
  const huge = { ...createEmptyBoardDocument(), objects: [{ id: 'mbobj_h', type: 'text', text: 'a'.repeat(BOARD_DOCUMENT_MAX_BYTES) }] }
  assert.throws(() => validateBoardDocument(huge, { pathCache }), (e) => e.code === BOARD_DOCUMENT_ERROR_CODES.TOO_LARGE)
})

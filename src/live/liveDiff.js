/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Board changes travel as patches of top-level BoardDocument nodes keyed by
// their stable MathBoard id: upserted nodes, removed ids, and the full order
// only when it changed in a way other than "removed some, appended new ones".

export function indexBoardDocument(document) {
  const ids = []
  const json = new Map()
  for (const node of document?.objects || []) {
    if (typeof node?.id !== 'string' || !node.id || json.has(node.id)) return null
    ids.push(node.id)
    json.set(node.id, JSON.stringify(node))
  }
  return { ids, json, title: document.title }
}

/**
 * @returns {{ index: object|null, patch: object|null }} patch is null when nothing changed;
 *   index is null when the document cannot be diffed (missing or duplicate ids).
 */
export function diffBoardDocuments(previous, document) {
  const index = indexBoardDocument(document)
  if (!index || !previous) return { index, patch: null }
  const upserts = []
  const removes = previous.ids.filter(id => !index.json.has(id))
  const added = []
  document.objects.forEach(node => {
    const before = previous.json.get(node.id)
    if (before === undefined) added.push(node.id)
    if (before !== index.json.get(node.id)) upserts.push(node)
  })
  const kept = previous.ids.filter(id => index.json.has(id))
  const expected = kept.concat(added)
  const orderChanged = expected.length !== index.ids.length
    || expected.some((id, position) => id !== index.ids[position])
  const titleChanged = index.title !== previous.title
  if (!upserts.length && !removes.length && !orderChanged && !titleChanged) return { index, patch: null }
  const patch = { upserts, removes }
  if (orderChanged) patch.order = index.ids
  if (titleChanged) patch.title = index.title
  return { index, patch }
}

/**
 * Apply a patch to an id-ordered node list. Pure: returns the next ids and
 * which ids must be (re)built, so the viewer can update only those objects.
 */
export function applyBoardPatch({ ids, nodes }, patch) {
  const nextNodes = new Map(nodes)
  const removed = new Set(patch.removes || [])
  removed.forEach(id => nextNodes.delete(id))
  let nextIds = ids.filter(id => !removed.has(id))
  const appended = []
  for (const node of patch.upserts || []) {
    if (typeof node?.id !== 'string') throw new Error('Live patch node is missing an id.')
    if (!nextNodes.has(node.id)) appended.push(node.id)
    nextNodes.set(node.id, node)
  }
  nextIds = nextIds.concat(appended)
  if (Array.isArray(patch.order)) {
    if (patch.order.length !== nextNodes.size || patch.order.some(id => !nextNodes.has(id))) {
      throw new Error('Live patch order does not match the board.')
    }
    nextIds = patch.order.slice()
  }
  return { ids: nextIds, nodes: nextNodes, changed: (patch.upserts || []).map(node => node.id), removed: [...removed] }
}

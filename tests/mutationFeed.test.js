import test from 'node:test'
import assert from 'node:assert/strict'
import { installMutationFeed, mutationCounter, onObjectMutation } from '../src/board/objects/mutationFeed.js'

test('installMutationFeed counts and reports set() calls through subclasses once', () => {
  class Base { _set(k, v) { this[k] = v } set(k, v) { this._set(k, v); return this } }
  class Child extends Base { _set(k, v) { super._set(k, v); this.seen = k } }
  assert.equal(installMutationFeed(Child), true)
  assert.equal(installMutationFeed(Child), false, 'already installed')
  const seen = []
  const off = onObjectMutation((object, key) => seen.push([object, key]))
  const start = mutationCounter()
  const c = new Child().set('left', 3)
  assert.equal(c.left, 3)
  assert.equal(c.seen, 'left')
  assert.equal(mutationCounter(), start + 1)
  assert.deepEqual(seen, [[c, 'left']])
  off()
  c.set('top', 1)
  assert.equal(seen.length, 1, 'unsubscribed')
})

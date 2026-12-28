import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCheckoutAttempts } from '../frontend/src/storefront/checkout-attempt.ts'

function fixture() {
  const data = new Map()
  const storage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  }
  let sequence = 0
  return { data, create: () => createCheckoutAttempts(() => storage, () => `attempt-${++sequence}`) }
}

test('the first attempt is persisted before the request and survives a reload', () => {
  const { data, create } = fixture()
  const original = create().get('shop-a')
  assert.equal(data.get('gastronexo:tienda:shop-a:intento'), original)
  assert.equal(create().get('shop-a'), original)
})

test('the pending key survives repeated attempts without being tied to cart changes', () => {
  const { create } = fixture()
  const attempts = create()
  const original = attempts.get('shop-a')
  assert.equal(attempts.get('shop-a'), original)
  assert.equal(attempts.get('shop-a'), original)
})

test('keys are isolated by storefront', () => {
  const { create } = fixture()
  const attempts = create()
  const a = attempts.get('shop-a')
  assert.notEqual(attempts.get('shop-b'), a)
  assert.equal(create().get('shop-a'), a)
})

test('after completion a new purchase gets a new key, also after reload', () => {
  const { create, data } = fixture()
  const attempts = create()
  const original = attempts.get('shop-a')
  const other = attempts.get('shop-b')
  attempts.complete('shop-a')
  assert.equal(data.has('gastronexo:tienda:shop-a:intento'), false)
  const next = create().get('shop-a')
  assert.notEqual(next, original)
  assert.equal(attempts.get('shop-a'), next)
  assert.equal(create().get('shop-b'), other)
})

test('when browser storage is blocked, retry and completion work in memory', () => {
  let sequence = 0
  const attempts = createCheckoutAttempts(() => { throw new Error('blocked') }, () => `attempt-${++sequence}`)
  const first = attempts.get('shop-a')
  assert.equal(attempts.get('shop-a'), first)
  attempts.complete('shop-a')
  assert.notEqual(attempts.get('shop-a'), first)
})

test('temporarily losing access to storage does not change an existing attempt', () => {
  const data = new Map()
  let blocked = false
  let sequence = 0
  const storage = { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: (key) => data.delete(key) }
  const attempts = createCheckoutAttempts(() => {
    if (blocked) throw new Error('blocked')
    return storage
  }, () => `attempt-${++sequence}`)
  const first = attempts.get('shop-a')
  blocked = true
  assert.equal(attempts.get('shop-a'), first)
  blocked = false
  assert.equal(attempts.get('shop-a'), first)
})

test('if clearing the persisted cart fails, preserve the key to prevent a duplicate on reload', () => {
  const { create } = fixture()
  const attempts = create()
  const first = attempts.get('shop-a')
  attempts.complete('shop-a', () => { throw new Error('blocked') })
  assert.equal(create().get('shop-a'), first)
})

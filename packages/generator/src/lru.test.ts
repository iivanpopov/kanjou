import { expect, it } from "vite-plus/test"

import { LRUCache } from "./lru"

// 1. Default
it("Should return undefined for a missing key", () => {
  const cache = new LRUCache<string, string>()

  expect(cache.get("missing")).toBeUndefined()
})

it("Should store and return a cached value", () => {
  const cache = new LRUCache<string, string>()
  cache.set("hello", "world")

  expect(cache.get("hello")).toBe("world")
})

// 2. Inputs and variants
const falsyValues = ["", 0, false, null, undefined]

falsyValues.forEach((value) => {
  it(`Should preserve falsy cached value ${String(value)}`, () => {
    const cache = new LRUCache<string, unknown>()
    cache.set("key", value)

    expect(cache.has("key")).toBe(true)
    expect(cache.get("key")).toBe(value)
    expect(cache.size).toBe(1)
  })
})

// 3. Behavior
it("Should evict the oldest entry when exceeding 1000 items", () => {
  const cache = new LRUCache<number, number>()
  for (let i = 0; i < 1001; i++) {
    cache.set(i, i)
  }

  expect(cache.size).toBe(1000)
  expect(cache.has(0)).toBe(false)
  expect(cache.has(1)).toBe(true)
  expect(cache.get(1000)).toBe(1000)
})

it("Should refresh key recency on get", () => {
  const cache = new LRUCache<number, number>()
  for (let i = 0; i < 1000; i++) {
    cache.set(i, i)
  }

  expect(cache.get(0)).toBe(0)
  cache.set(1000, 1000)

  expect(cache.size).toBe(1000)
  expect(cache.has(0)).toBe(true)
  expect(cache.has(1)).toBe(false)
})

it("Should refresh key recency on set without evicting", () => {
  const cache = new LRUCache<number, number>()
  for (let i = 0; i < 1000; i++) {
    cache.set(i, i)
  }

  cache.set(0, 9999)
  cache.set(1000, 1000)

  expect(cache.size).toBe(1000)
  expect(cache.get(0)).toBe(9999)
  expect(cache.has(1)).toBe(false)
})

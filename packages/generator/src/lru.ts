export class LRUCache<Key = string, Value = unknown> extends Map<Key, Value> {
  get(key: Key): Value | undefined {
    if (!super.has(key)) return undefined
    const value = super.get(key) as Value
    super.delete(key)
    super.set(key, value)
    return value
  }

  set(key: Key, value: Value): this {
    if (super.has(key)) {
      super.delete(key)
    } else if (this.size >= 1000) {
      const oldest = this.keys().next()
      if (!oldest.done) super.delete(oldest.value)
    }

    return super.set(key, value)
  }
}

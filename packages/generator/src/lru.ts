export class LRUCache<Key = string, Value = unknown> extends Map<Key, Value> {
  override get(key: Key): Value | undefined {
    const value = super.get(key) as Value
    if (!value) return undefined
    super.delete(key)
    super.set(key, value)
    return value
  }

  override set(key: Key, value: Value): this {
    if (super.has(key)) {
      super.delete(key)
    } else if (this.size >= 1000) {
      const oldest = this.keys().next()
      if (!oldest.done) super.delete(oldest.value)
    }

    return super.set(key, value)
  }
}

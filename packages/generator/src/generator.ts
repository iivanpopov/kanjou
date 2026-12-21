import type { Format, Message, Namespace } from '@kanjou/core'

import { LRUCache } from './lru'

export class Generator {
  cache = new LRUCache<string, Message>()

  generateNamespace = (_messages: Record<string, string>): Namespace => {
    const formats: Format[] = []
    const messages: Message[] = []

    return [formats, messages]
  }
}

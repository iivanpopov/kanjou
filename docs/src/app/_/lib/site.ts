import { createGetUrl } from "fumadocs-core/source"

import { DOCS_IMAGE_ROUTE } from "../constants/site.ts"

const getImageUrl = createGetUrl(DOCS_IMAGE_ROUTE)

export const getPageImageUrl = (page: { slugs: string[]; locale?: string }) => {
  const segments = [...page.slugs, "image.webp"]

  return { segments, url: getImageUrl(segments, page.locale) }
}

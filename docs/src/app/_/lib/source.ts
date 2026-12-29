import { llms, loader } from "fumadocs-core/source"
import { defineDocs } from "fumadocs-mdx/macro"

import { DOCS_ROUTE } from "#app/_/constants/site"

const docs = defineDocs({
  dir: "content/docs",
})

export const docsClient = docs.client()

export const source = loader(docs.toFumadocsSource(), {
  baseUrl: DOCS_ROUTE,
})

export const docsLlms = llms(source, {
  renderPage: async (page) => `# ${page.data.title} (${page.url})

${await page.data.getText("processed")}`,
})

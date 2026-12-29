import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
  MarkdownCopyButton,
  ViewOptionsPopover,
} from "fumadocs-ui/layouts/notebook/page"
import { use } from "react"

import { GIT_CONFIG } from "#app/_/constants/site"
import { getMdxComponents } from "#app/_/lib/mdx"
import { docsClient } from "#app/_/lib/source"
import { DocFooter } from "#app/docs/_/components/doc-footer"

interface DocContentProps {
  path: string
  title: string
  description?: string
  markdownUrl: string
}

export const DocContent = (props: DocContentProps) => {
  const page = docsClient.getPage(props.path)
  if (!page) throw new Error(`unknown page: ${props.path}`)

  const content = use(page.load())
  const Mdx = page.body

  return (
    <DocsPage
      toc={content.toc}
      tableOfContent={{ style: "normal", single: true }}
      slots={{ footer: DocFooter }}
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <DocsTitle>{props.title}</DocsTitle>
          <DocsDescription className="mb-0">{props.description}</DocsDescription>
        </div>
        <div className="flex shrink-0 flex-row items-center gap-2 sm:pt-1">
          <MarkdownCopyButton markdownUrl={props.markdownUrl} />
          <ViewOptionsPopover
            markdownUrl={props.markdownUrl}
            githubUrl={`https://github.com/${GIT_CONFIG.user}/${GIT_CONFIG.repo}/blob/${GIT_CONFIG.branch}/docs/content/docs/${encodeURI(props.path)}`}
          />
        </div>
      </div>
      <DocsBody>
        <Mdx components={getMdxComponents()} />
      </DocsBody>
    </DocsPage>
  )
}

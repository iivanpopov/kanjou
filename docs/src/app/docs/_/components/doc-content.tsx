import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
  MarkdownCopyButton,
  ViewOptionsPopover,
} from "fumadocs-ui/layouts/docs/page"
import { use } from "react"

import { GIT_CONFIG } from "#app/_/constants/site"
import { getMdxComponents } from "#app/_/lib/mdx"
import { docsClient } from "#app/_/lib/source"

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
    <DocsPage toc={content.toc}>
      <DocsTitle>{props.title}</DocsTitle>
      <DocsDescription>{props.description}</DocsDescription>
      <div className="-mt-4 flex flex-row items-center gap-2 border-b pb-6">
        <MarkdownCopyButton markdownUrl={props.markdownUrl} />
        <ViewOptionsPopover
          markdownUrl={props.markdownUrl}
          githubUrl={`https://github.com/${GIT_CONFIG.user}/${GIT_CONFIG.repo}/blob/${GIT_CONFIG.branch}/docs/content/docs/${encodeURI(props.path)}`}
        />
      </div>
      <DocsBody>
        <Mdx components={getMdxComponents()} />
      </DocsBody>
    </DocsPage>
  )
}

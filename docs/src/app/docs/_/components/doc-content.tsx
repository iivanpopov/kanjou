import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
  MarkdownCopyButton,
  ViewOptionsPopover,
} from "fumadocs-ui/layouts/docs/page"
import { use } from "react"

import { useMdxComponents } from "#app/_/components/mdx"
import { gitConfig } from "#app/_/lib/site"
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
          githubUrl={`https://github.com/${gitConfig.user}/${gitConfig.repo}/blob/${gitConfig.branch}/docs/content/docs/${encodeURI(props.path)}`}
        />
      </div>
      <DocsBody>
        <Mdx components={useMdxComponents()} />
      </DocsBody>
    </DocsPage>
  )
}

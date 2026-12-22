import type { MDXComponents } from "mdx/types"
import defaultMdxComponents from "fumadocs-ui/mdx"

export const getMdxComponents = (components?: MDXComponents) =>
  ({
    ...defaultMdxComponents,
    ...components,
  }) satisfies MDXComponents

export const useMdxComponents = getMdxComponents

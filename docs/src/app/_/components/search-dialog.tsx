"use client"

import type { SharedProps } from "fumadocs-ui/contexts/search"
import { useStaticSearch } from "fumadocs-core/search/client"
import {
  SearchDialog,
  SearchDialogClose,
  SearchDialogContent,
  SearchDialogHeader,
  SearchDialogIcon,
  SearchDialogInput,
  SearchDialogList,
  SearchDialogOverlay,
} from "fumadocs-ui/components/dialog/search"
import { useI18n } from "fumadocs-ui/contexts/i18n"

import { SEARCH_ROUTE } from "#app/_/constants/site"

type DocsSearchDialogProps = SharedProps

export const DocsSearchDialog = (props: DocsSearchDialogProps) => {
  const i18n = useI18n()
  const search = useStaticSearch({ from: SEARCH_ROUTE, locale: i18n.locale })

  return (
    <SearchDialog {...search} {...props}>
      <SearchDialogOverlay />
      <SearchDialogContent>
        <SearchDialogHeader>
          <SearchDialogIcon />
          <SearchDialogInput />
          <SearchDialogClose />
        </SearchDialogHeader>
        <SearchDialogList />
      </SearchDialogContent>
    </SearchDialog>
  )
}

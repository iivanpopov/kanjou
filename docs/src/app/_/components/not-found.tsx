import { HomeLayout } from "fumadocs-ui/layouts/home"
import { DefaultNotFound } from "fumadocs-ui/layouts/home/not-found"

import { Brand } from "#app/_/components/brand"
import { GITHUB_URL } from "#app/_/constants/site"

export const NotFound = () => (
  <HomeLayout nav={{ title: <Brand /> }} githubUrl={GITHUB_URL}>
    <DefaultNotFound />
  </HomeLayout>
)

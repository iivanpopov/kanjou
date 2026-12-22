import { HomeLayout } from "fumadocs-ui/layouts/home"
import { DefaultNotFound } from "fumadocs-ui/layouts/home/not-found"

import { baseOptions } from "#app/_/lib/base-options"

export const NotFound = () => (
  <HomeLayout {...baseOptions()}>
    <DefaultNotFound />
  </HomeLayout>
)

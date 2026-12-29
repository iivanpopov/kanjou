import { Logo } from "#app/_/components/logo"
import { APP_NAME } from "#app/_/constants/site"

export const Brand = () => (
  <span className="inline-flex items-center gap-2 font-semibold">
    <Logo className="size-5" aria-hidden="true" />
    {APP_NAME}
  </span>
)

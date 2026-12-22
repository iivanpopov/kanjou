import type { SVGProps } from "react"

type LogoProps = SVGProps<SVGSVGElement>

export const Logo = (props: LogoProps) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" {...props}>
    <path d="M3 3h9.6L8.2 10.5H3V3Zm0 10.5h5.2L12.6 21H3v-7.5ZM16 3h5l-6.5 9L21 21h-5l-6.5-9L16 3Z" />
  </svg>
)

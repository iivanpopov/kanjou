import type { SVGProps } from "react"

type LogoProps = SVGProps<SVGSVGElement>

export const Logo = (props: LogoProps) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" {...props}>
    <path d="M3 2h3v16H3V2Zm10 0h4l-5 8 5 8h-4l-5-8 5-8Z" />
  </svg>
)

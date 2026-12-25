"use client"

import { useTheme } from "next-themes"
import { useEffect, useRef, useSyncExternalStore } from "react"

const VERTEX_SHADER = `
attribute vec2 position;
void main() {
  gl_Position = vec4(position, 0.0, 1.0);
}
`

const FRAGMENT_SHADER = `
precision highp float;
uniform vec2 resolution;
uniform float time;
uniform vec3 waveColor;
uniform vec3 backgroundColor;
uniform float pixelSize;

float hash(vec2 p){
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

void main(){
  float cellSize = pixelSize * 9.0;
  vec2 cell = floor(gl_FragCoord.xy / cellSize);
  vec2 local = fract(gl_FragCoord.xy / cellSize) - 0.5;
  vec2 centerUv = (cell + 0.5) * cellSize / resolution.xy;
  vec2 aspectUv = centerUv - 0.5;
  aspectUv.x *= resolution.x / resolution.y;

  float bandA = sin((cell.x * 0.28 + cell.y * 0.22) - time * 0.9);
  float bandB = cos((cell.x * 0.16 - cell.y * 0.31) + time * 0.55);
  float phase = hash(cell) * 6.2831853;
  float shimmer = 0.5 + 0.5 * sin(time * 0.65 + phase);
  float energy = clamp((bandA * 0.5 + 0.5) * (0.45 + 0.55 * (bandB * 0.5 + 0.5)), 0.0, 1.0);
  energy = mix(energy, energy * shimmer, 0.28);

  float focus = smoothstep(-0.35, 0.65, aspectUv.x + 0.18);
  float edgeFade = 1.0 - smoothstep(0.45, 0.98, length(vec2(aspectUv.x * 0.62, aspectUv.y * 1.1)));
  float mask = focus * edgeFade;

  float squareHalf = mix(0.06, 0.4, pow(energy, 1.6) * mask);
  float dist = max(abs(local.x), abs(local.y));
  float fill = 1.0 - smoothstep(squareHalf - 0.04, squareHalf + 0.04, dist);

  float tint = mix(0.2, 1.0, pow(energy, 1.15)) * (0.28 + 0.72 * mask);
  vec3 col = mix(backgroundColor, waveColor, fill * tint);
  gl_FragColor = vec4(col, 1.0);
}
`

const ANIMATION_DELAY_MS = 600

const subscribeNoop = () => () => {}

const getClientSnapshot = () => true

const getServerSnapshot = () => false

const compileShader = (gl: WebGLRenderingContext, type: number, source: string) => {
  const shader = gl.createShader(type)
  if (!shader) return null
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader)
    return null
  }
  return shader
}

export const DitherBackdrop = () => {
  const theme = useTheme()
  const isMounted = useSyncExternalStore(subscribeNoop, getClientSnapshot, getServerSnapshot)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const colorsRef = useRef<{
    backgroundColor: [number, number, number]
    waveColor: [number, number, number]
  }>({
    backgroundColor: [0.04, 0.04, 0.04],
    waveColor: [0.42, 0.42, 0.42],
  })

  const isDark = isMounted ? theme.resolvedTheme !== "light" : true

  useEffect(() => {
    colorsRef.current = {
      backgroundColor: isDark ? [0.04, 0.04, 0.04] : [1, 1, 1],
      waveColor: isDark ? [0.42, 0.42, 0.42] : [0.58, 0.58, 0.58],
    }
  }, [isDark])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const gl = canvas.getContext("webgl", { antialias: true })
    if (!gl) return

    const vertexShader = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER)
    const fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER)
    const program = gl.createProgram()
    if (!vertexShader || !fragmentShader || !program) return

    gl.attachShader(program, vertexShader)
    gl.attachShader(program, fragmentShader)
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return

    gl.useProgram(program)

    const buffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    )
    const positionLocation = gl.getAttribLocation(program, "position")
    gl.enableVertexAttribArray(positionLocation)
    gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0)

    const uniforms = {
      resolution: gl.getUniformLocation(program, "resolution"),
      time: gl.getUniformLocation(program, "time"),
      waveColor: gl.getUniformLocation(program, "waveColor"),
      backgroundColor: gl.getUniformLocation(program, "backgroundColor"),
      pixelSize: gl.getUniformLocation(program, "pixelSize"),
    }

    const devicePixelRatio = Math.min(window.devicePixelRatio || 1, 2)

    const resize = () => {
      const parentWidth = canvas.parentElement?.clientWidth ?? 0
      const parentHeight = canvas.parentElement?.clientHeight ?? 0
      const width = canvas.clientWidth || parentWidth || window.innerWidth
      const height = canvas.clientHeight || parentHeight || window.innerHeight
      canvas.width = Math.floor(width * devicePixelRatio)
      canvas.height = Math.floor(height * devicePixelRatio)
      gl.viewport(0, 0, canvas.width, canvas.height)
    }

    const drawFrame = (time: number) => {
      const currentColors = colorsRef.current
      gl.uniform2f(uniforms.resolution, canvas.width, canvas.height)
      gl.uniform1f(uniforms.time, time)
      gl.uniform3f(
        uniforms.waveColor,
        currentColors.waveColor[0],
        currentColors.waveColor[1],
        currentColors.waveColor[2],
      )
      gl.uniform3f(
        uniforms.backgroundColor,
        currentColors.backgroundColor[0],
        currentColors.backgroundColor[1],
        currentColors.backgroundColor[2],
      )
      gl.uniform1f(uniforms.pixelSize, 2 * devicePixelRatio)
      gl.drawArrays(gl.TRIANGLES, 0, 6)
    }

    resize()

    let animationFrameId = 0
    let animationStart = performance.now()
    let isAnimating = false

    const getElapsedSeconds = () => (isAnimating ? (performance.now() - animationStart) * 0.001 : 0)

    const handleResize = () => {
      resize()
      drawFrame(getElapsedSeconds())
    }

    const render = () => {
      drawFrame(getElapsedSeconds())
      animationFrameId = requestAnimationFrame(render)
    }

    window.addEventListener("resize", handleResize)

    drawFrame(0)
    const isReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const delayTimerId = isReducedMotion
      ? 0
      : window.setTimeout(() => {
          isAnimating = true
          animationStart = performance.now()
          render()
        }, ANIMATION_DELAY_MS)

    return () => {
      cancelAnimationFrame(animationFrameId)
      window.clearTimeout(delayTimerId)
      window.removeEventListener("resize", handleResize)
      gl.deleteProgram(program)
      gl.deleteBuffer(buffer)
    }
  }, [])

  return (
    <div className="pointer-events-none absolute inset-0 opacity-90" aria-hidden="true">
      <canvas ref={canvasRef} className="block size-full" />
    </div>
  )
}

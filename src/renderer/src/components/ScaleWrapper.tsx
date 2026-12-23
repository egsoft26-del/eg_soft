import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'

const DESIGN_WIDTH = 1366
const DESIGN_HEIGHT = 768
const MAX_VIEWPORT_DIMENSION = 16384
const MIN_SCALE = 0.25
const MAX_SCALE = 3

function getScale() {
  // In this Electron build, innerWidth/innerHeight can return corrupted values
  // even while the document viewport reports its real dimensions.
  const viewportWidth = document.documentElement.clientWidth
  const viewportHeight = document.documentElement.clientHeight

  const validDimensions =
    Number.isFinite(viewportWidth) &&
    Number.isFinite(viewportHeight) &&
    viewportWidth > 0 &&
    viewportHeight > 0 &&
    viewportWidth <= MAX_VIEWPORT_DIMENSION &&
    viewportHeight <= MAX_VIEWPORT_DIMENSION

  if (!validDimensions) return 1

  const scale = Math.min(
    viewportWidth / DESIGN_WIDTH,
    viewportHeight / DESIGN_HEIGHT
  )

  if (!Number.isFinite(scale) || scale <= 0) return 1
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))
}

type ScaleWrapperProps = { children: ReactNode }

export default function ScaleWrapper({ children }: ScaleWrapperProps) {
  const [scale, setScale] = useState(getScale)

  useEffect(() => {
    const updateScale = () => setScale(getScale())
    window.addEventListener('resize', updateScale)
    return () => window.removeEventListener('resize', updateScale)
  }, [])

  const stageStyle: CSSProperties = {
    width: DESIGN_WIDTH * scale,
    height: DESIGN_HEIGHT * scale,
    position: 'relative',
    flex: '0 0 auto'
  }
  const canvasStyle: CSSProperties = {
    width: DESIGN_WIDTH,
    height: DESIGN_HEIGHT,
    transform: `scale(${scale})`,
    transformOrigin: 'top left',
    position: 'absolute',
    containerType: 'size',
    containerName: 'egsoft-canvas',
    top: 0,
    left: 0
  }

  return (
    <div className="egsoft-scale-viewport" dir="rtl">
      <div style={stageStyle}>
        <div className="egsoft-design-canvas" style={canvasStyle}>
          {children}
        </div>
      </div>
    </div>
  )
}

import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'

const DESIGN_WIDTH = 1366
const DESIGN_HEIGHT = 768

function getScale() {
  return Math.min(window.innerWidth / DESIGN_WIDTH, window.innerHeight / DESIGN_HEIGHT)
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

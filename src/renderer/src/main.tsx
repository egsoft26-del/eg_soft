import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles.css'

// The approved V2 design is based on a 1920x1080 physical display.
// Convert that reference canvas to CSS pixels using the current display scale,
// then scale the complete canvas to the available Electron viewport.
const DESIGN_WIDTH = 1920
const DESIGN_HEIGHT = 1080

function fitApplicationToScreen() {
  const root = document.getElementById('root')
  if (!root) return

  const dpr = window.devicePixelRatio || 1
  const canvasWidth = DESIGN_WIDTH / dpr
  const canvasHeight = DESIGN_HEIGHT / dpr
  const scaleX = window.innerWidth / canvasWidth
  const scaleY = window.innerHeight / canvasHeight

  root.style.width = `${canvasWidth}px`
  root.style.height = `${canvasHeight}px`
  root.style.position = 'fixed'
  root.style.left = '0'
  root.style.top = '0'
  root.style.transformOrigin = 'top left'
  root.style.transform = `scale(${scaleX}, ${scaleY})`
  root.style.containerType = 'size'
  root.style.containerName = 'app'
  root.style.overflow = 'hidden'
}

fitApplicationToScreen()
window.addEventListener('resize', fitApplicationToScreen)

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App /></React.StrictMode>
)

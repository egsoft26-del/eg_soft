import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles.css'

// Keep the approved V2 layout on a fixed 1920x1080 design canvas.
// Scale the complete interface in both directions so its proportions and
// element positions remain consistent while filling every screen size.
const DESIGN_WIDTH = 1920
const DESIGN_HEIGHT = 1080

function fitApplicationToScreen() {
  const root = document.getElementById('root')
  if (!root) return

  const scaleX = window.innerWidth / DESIGN_WIDTH
  const scaleY = window.innerHeight / DESIGN_HEIGHT

  root.style.width = `${DESIGN_WIDTH}px`
  root.style.height = `${DESIGN_HEIGHT}px`
  root.style.position = 'fixed'
  root.style.left = '0'
  root.style.top = '0'
  root.style.transformOrigin = 'top left'
  root.style.transform = `scale(${scaleX}, ${scaleY})`
  root.style.overflow = 'hidden'
}

fitApplicationToScreen()
window.addEventListener('resize', fitApplicationToScreen)

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App /></React.StrictMode>
)

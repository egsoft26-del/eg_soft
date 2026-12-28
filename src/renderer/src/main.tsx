import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import AppDialogHost from './components/AppDialogHost'
import { startWindowFocusGuard } from './lib/focusGuard'
import './styles.css'

// حارس التركيز قبل أي حاجة: لو النافذة فتحت ومش ماسكة التركيز، الكتابة بترجع بأول كليك.
startWindowFocusGuard()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App /><AppDialogHost /></React.StrictMode>
)

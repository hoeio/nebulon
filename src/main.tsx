import { createRoot } from 'react-dom/client'
import { App } from './App'
import { watchAuth } from './store'
import './styles.css'

watchAuth()
createRoot(document.getElementById('root')!).render(<App />)

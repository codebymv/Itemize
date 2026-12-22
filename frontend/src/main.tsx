import { createRoot } from 'react-dom/client'
import { startMonitoring } from './lib/monitoring'
import { reloadOnStaleChunk } from './lib/reloadOnStaleChunk'
import App from './App.tsx'
import './index.css'

reloadOnStaleChunk()
startMonitoring()

createRoot(document.getElementById("root")!).render(<App />);

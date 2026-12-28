import Konva from 'konva';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './index.css';

// Drawing at more than 2x the screen's pixels costs speed and looks the same.
Konva.pixelRatio = Math.min(window.devicePixelRatio, 2);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

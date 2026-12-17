import { createRoot } from 'react-dom/client';
import '@fontsource-variable/atkinson-hyperlegible-next';
import '@fontsource-variable/atkinson-hyperlegible-mono';
import '@fontsource-variable/doto';
import './styles/app.css';
import './styles/settings.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(<App />);

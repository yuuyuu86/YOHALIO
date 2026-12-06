import { createRoot } from 'react-dom/client';
import './styles.css';
import { App } from './App';
import { Notch } from './Notch';

const isNotch = window.location.hash === '#notch';
createRoot(document.getElementById('root')!).render(isNotch ? <Notch /> : <App />);

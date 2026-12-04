import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import './panel.css';
import './pages.css';
import './chat/chat.css';
import './nightshift.css';
import './addproject.css';
import './apps.css';
import './responsive.css';
import './mobile.css';

createRoot(document.getElementById('root')!).render(<App />);

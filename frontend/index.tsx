import './i18n';
import './model-preview.js';
import './camera/virtual-camera.js';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { LoginPage } from './auth/LoginPage';

const app = document.getElementById('fork-app');
if (app) createRoot(app).render(<App />);
const login = document.getElementById('fork-login');
if (login) createRoot(login).render(<LoginPage />);

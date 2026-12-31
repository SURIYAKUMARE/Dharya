import { listenForChatPush } from './services/pushChatRoute';
import { refreshAttachment } from './services/chatMedia';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';


listenForChatPush();
document.addEventListener('error', refreshAttachment, true);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);


import React from 'react';
import ReactDOM from 'react-dom/client';
import { Welcome } from './Welcome';
import './welcome.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Welcome />
  </React.StrictMode>,
);

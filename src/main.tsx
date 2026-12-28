import React from 'react';
import ReactDOM from 'react-dom/client';
import Cockpit from './Cockpit';
import { Guard, guardNotice } from './components/Guard';
import './styles/base.css';
import './styles/app.css';
import './styles/markdown.css';
import './styles/narrow.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {/* The last net: an error above the app's own shows its words, not an empty page. */}
    <Guard fallback={(error, retry) => <div id="app" className="app-loading">{guardNotice(error, retry)}</div>}>
      <Cockpit />
    </Guard>
  </React.StrictMode>
);

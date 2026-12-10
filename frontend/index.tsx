import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { RequestsPage } from './RequestsPage';
import { StatementPage } from './finance/StatementPage';

function ForkApp({ view }: { view: 'requests' | 'statement' }) {
  const [active, setActive] = useState(() => location.hash.split('/')[0] === `#${view}`);
  useEffect(() => {
    const update = () => setActive(location.hash.split('/')[0] === `#${view}`);
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, [view]);
  return active ? view === 'requests' ? <RequestsPage /> : <StatementPage /> : null;
}

for (const view of ['requests', 'statement'] as const) {
  const container = document.getElementById(`fork-${view}`);
  if (container) createRoot(container).render(<ForkApp view={view} />);
}

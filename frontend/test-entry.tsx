import { renderToStaticMarkup } from 'react-dom/server';
import { RequestCard } from './components/RequestCard';
import type { RequestItem, User } from './types';
import { ActivityTable, Pagination } from './finance/StatementEntries';
import type { Entry } from './finance/types';
import { FinanceDialog } from './finance/FinanceDialog';
import { Panel } from './components/Panel';
import { Card } from './components/Card';
import { Button } from './components/Button';

export function renderRequest(item: RequestItem, user: User) {
  return renderToStaticMarkup(<RequestCard item={item} user={user} refresh={async () => {}} notify={() => {}} />);
}

export function renderActivity(entries: Entry[], offset: number, hasNext: boolean) {
  return renderToStaticMarkup(
    <>
      <ActivityTable entries={entries} />
      <Pagination label="Account activity pages" offset={offset} hasNext={hasNext} onChange={() => {}} />
    </>
  );
}

export function renderExpenseDialog(users: User[]) {
  return renderToStaticMarkup(
    <FinanceDialog action="expense" users={users} close={() => {}} submit={async () => true} />
  );
}

export function renderAtoms() {
  return renderToStaticMarkup(
    <Panel className="sample" aria-label="Example">
      <Panel.Header>
        <Panel.Title>Title</Panel.Title>
        <Panel.Description>Details</Panel.Description>
      </Panel.Header>
      <Card className="item">
        <Button variant="primary" size="small">
          Open
        </Button>
      </Card>
    </Panel>
  );
}

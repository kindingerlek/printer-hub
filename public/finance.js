const Finance = (() => {
  const $ = (id) => document.getElementById(id);
  const money = (cents) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);
  let offset = 0;
  let reviewOffset = 0;
  let activityRequest = 0;
  let reviewRequest = 0;
  const pageSize = 10;
  let pendingPayment = null;
  async function page() {
    const request = ++activityRequest;
    const rows = await api(`/api/statement?offset=${offset}&limit=${pageSize + 1}`);
    if (request !== activityRequest) return;
    const hasNext = rows.length > pageSize;
    rows.length = Math.min(rows.length, pageSize);
    $('finance-rows').replaceChildren();
    $('finance-empty').hidden = rows.length !== 0;
    for (const row of rows) {
      const tr = document.createElement('tr');
      const values = [new Date(row.createdAt).toLocaleString(), ({ expense: 'Shared expense', payment: 'Payment', reversal: 'Reversal' })[row.kind] || row.kind, row.description, money(row.cents)];
      for (const [index, value] of values.entries()) {
        const td = document.createElement('td'); td.textContent = value; td.dataset.label = ['Date', 'Source', 'Description', 'Amount'][index]; tr.append(td);
      }
      tr.children[2].append(Object.assign(document.createElement('small'), { className: 'finance-entry-id', textContent: row.id }));
      tr.lastElementChild.className = 'num finance-amount';
      $('finance-rows').append(tr);
    }
    $('finance-prev').disabled = offset === 0;
    $('finance-next').disabled = !hasNext;
    $('finance-page').textContent = `Page ${Math.floor(offset / pageSize) + 1}`;
  }
  async function render() {
    try {
      offset = 0;
      const balance = await api('/api/balance');
      $('finance-balance').textContent = money(balance.cents);
      await renderDebts();
      await page();
      const admin = document.body.dataset.role === 'admin';
      $('finance-admin').hidden = !admin;
      $('finance-add').hidden = !admin;
      if (admin) {
        const users = await api('/api/users');
        $('finance-expense').elements.paidBy.replaceChildren(...users.map((user) => new Option(user.username, user.id)));
        $('finance-payment').elements.userId.replaceChildren(...users.map((user) => new Option(user.username, user.id)));
        $('finance-payment').elements.recipientId.replaceChildren(...users.map((user) => new Option(user.username, user.id)));
        $('finance-reversal').elements.userId.replaceChildren(...users.map((user) => new Option(user.username, user.id)));
        $('finance-review-user').replaceChildren(...users.map((user) => new Option(user.username, user.id)));
        $('finance-members').replaceChildren(...users.map((user) => {
          const row = document.createElement('tr');
          const member = document.createElement('td'); member.textContent = user.username;
          const weight = document.createElement('td');
          const input = document.createElement('input'); input.name = user.id; input.inputMode = 'decimal'; input.placeholder = '—'; input.setAttribute('aria-label', `Weight for ${user.username}`);
          input.addEventListener('input', updateShares); weight.append(input);
          const share = document.createElement('td'); share.className = 'num finance-share'; share.textContent = '—';
          row.append(member, weight, share); return row;
        }));
        updateShares();
        await renderMissingParties(users);
        reviewOffset = 0;
        await review();
      }
    } catch (err) { toast(err.message, true); }
  }
  async function renderMissingParties(users) {
    const entries = await api('/api/debt-parties');
    $('finance-unassigned').hidden = !entries.length;
    const list = $('finance-unassigned-list'); list.replaceChildren();
    for (const entry of entries) {
      const row = document.createElement('form'); row.className = 'finance-party-row';
      const label = document.createElement('label');
      label.textContent = `${entry.description} · ${money(entry.cents)} · ${entry.kind === 'expense' ? 'Paid by' : 'Paid to'}`;
      const select = document.createElement('select'); select.required = true;
      select.append(new Option('Select a member', ''));
      for (const user of users) if (entry.kind !== 'payment' || user.id !== entry.payerId) select.append(new Option(user.username, user.id));
      label.append(select);
      const button = Object.assign(document.createElement('button'), { type: 'submit', className: 'btn small', textContent: 'Save' });
      row.append(label, button);
      row.onsubmit = async (event) => {
        event.preventDefault(); button.disabled = true;
        try { await api('/api/debt-parties', { body: { kind: entry.kind, id: entry.id, memberId: select.value } }); toast('Member identified'); await render(); }
        catch (err) { toast(err.message, true); button.disabled = false; }
      };
      list.append(row);
    }
  }
  async function renderDebts() {
    const data = await api('/api/debts');
    const list = $('finance-debts-list'); list.replaceChildren();
    if (!data.transfers.length) list.append(Object.assign(document.createElement('p'), { className: 'finance-caption', textContent: 'No transfers to show.' }));
    for (const entry of data.transfers) {
      const row = Object.assign(document.createElement('div'), { className: 'finance-debt-row' });
      row.append(Object.assign(document.createElement('span'), { textContent: `${entry.fromName} → ${entry.toName}` }), Object.assign(document.createElement('strong'), { textContent: money(entry.cents) }));
      list.append(row);
    }
    const missing = $('finance-debts-missing');
    missing.hidden = !data.missingExpenses && !data.missingPayments;
    missing.textContent = `${data.missingExpenses} expense(s) without a payer and ${data.missingPayments} payment(s) without a recipient are excluded.`;
  }
  function updateShares() {
    const rows = [...$('finance-members').rows];
    for (const row of rows) row.querySelector('.finance-share').textContent = '—';
    const status = $('finance-split-status'); status.textContent = '';
    const total = Number($('finance-expense').elements.cents.value);
    const members = rows.map((row) => row.querySelector('input')).filter((input) => input.value.trim()).map((input) => ({ id: input.name, weight: input.value.trim().replace(',', '.') }));
    if (!members.length || !Number.isSafeInteger(total) || total <= 0) return;
    try {
      const shares = new Map(window.splitExpense(total, members).map((share) => [share.id, share.cents]));
      for (const row of rows) {
        const id = row.querySelector('input').name;
        if (shares.has(id)) row.querySelector('.finance-share').textContent = money(shares.get(id));
      }
    } catch { status.textContent = 'Enter positive weights with up to nine decimal places.'; }
  }
  $('finance-expense').elements.cents.addEventListener('input', updateShares);
  const dialog = $('finance-dialog');
  const actionInfo = { expense: ['Shared expense', 'Split a cost between members.'], payment: ['Payment', 'Record a payment from a member.'], reversal: ['Reverse an entry', 'The original entry remains on record.'] };
  $('finance-add').addEventListener('click', (event) => {
    const button = event.target.closest('[data-finance-action]');
    if (!button) return;
    const action = button.dataset.financeAction;
    for (const name of Object.keys(actionInfo)) $(`finance-${name}`).hidden = name !== action;
    $('finance-dialog-title').textContent = actionInfo[action][0];
    $('finance-dialog-hint').textContent = actionInfo[action][1];
    $('finance-add').open = false;
    dialog.showModal();
  });
  $('finance-dialog-close').onclick = () => dialog.close();
  $('finance-prev').onclick = () => { offset = Math.max(0, offset - pageSize); page().catch((err) => toast(err.message, true)); };
  $('finance-next').onclick = () => { offset += pageSize; page().catch((err) => toast(err.message, true)); };
  async function review() {
    const userId = $('finance-review-user').value;
    if (!userId) return;
    const request = ++reviewRequest;
    const result = await api(`/api/member-statement/${encodeURIComponent(userId)}?offset=${reviewOffset}&limit=${pageSize + 1}`);
    if (request !== reviewRequest) return;
    const hasNext = result.entries.length > pageSize;
    result.entries.length = Math.min(result.entries.length, pageSize);
    const box = $('finance-review'); box.replaceChildren();
    const balance = Object.assign(document.createElement('p'), { className: 'finance-review-balance', textContent: `Balance: ${money(result.balance)}` });
    box.append(balance);
    if (!result.entries.length) box.append(Object.assign(document.createElement('p'), { className: 'finance-caption', textContent: 'No entries for this member yet.' }));
    for (const entry of result.entries) {
      const row = Object.assign(document.createElement('div'), { className: 'finance-review-row' });
      const details = document.createElement('div');
      details.append(Object.assign(document.createElement('span'), { textContent: entry.description }), Object.assign(document.createElement('small'), { className: 'finance-entry-id', textContent: entry.id }));
      row.append(details, Object.assign(document.createElement('strong'), { textContent: money(entry.cents) }));
      box.append(row);
    }
    $('finance-review-prev').disabled = reviewOffset === 0;
    $('finance-review-next').disabled = !hasNext;
    $('finance-review-page').textContent = `Page ${Math.floor(reviewOffset / pageSize) + 1}`;
  }
  $('finance-review-user').onchange = () => { reviewOffset = 0; review().catch((err) => toast(err.message, true)); };
  $('finance-review-prev').onclick = () => { reviewOffset = Math.max(0, reviewOffset - pageSize); review().catch((err) => toast(err.message, true)); };
  $('finance-review-next').onclick = () => { reviewOffset += pageSize; review().catch((err) => toast(err.message, true)); };
  const pending = new Map();
  async function submit(form, endpoint, payload) {
    const fingerprint = JSON.stringify(payload);
    let request = pending.get(form);
    if (!request || request.fingerprint !== fingerprint) { request = { fingerprint, requestId: crypto.randomUUID() }; pending.set(form, request); }
    const button = form.querySelector('button'); button.disabled = true;
    try {
      await api(endpoint, { body: { ...payload, requestId: request.requestId } });
      pending.delete(form); form.reset(); dialog.close(); toast('Entry recorded'); await render();
    } catch (err) { toast(err.message, true); }
    finally { button.disabled = false; }
  }
  $('finance-expense').onsubmit = (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const members = [...$('finance-members').querySelectorAll('input')].filter((input) => input.value.trim()).map((input) => ({ id: input.name, weight: input.value.trim().replace(',', '.') }));
    submit(form, '/api/expenses', { description: form.elements.description.value, paidBy: form.elements.paidBy.value, totalCents: Number(form.elements.cents.value), members });
  };
  $('finance-reversal').onsubmit = (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    submit(form, '/api/financial-entries', { userId: form.elements.userId.value, kind: 'reversal', originalId: form.elements.originalId.value.trim(), description: form.elements.description.value });
  };
  $('finance-payment').onsubmit = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const payload = { userId: form.elements.userId.value, recipientId: form.elements.recipientId.value, kind: 'payment', cents: Number(form.elements.cents.value), description: form.elements.description.value };
    const fingerprint = JSON.stringify(payload);
    if (!pendingPayment || pendingPayment.fingerprint !== fingerprint) pendingPayment = { fingerprint, requestId: crypto.randomUUID() };
    const button = form.querySelector('button'); button.disabled = true;
    try {
      await api('/api/financial-entries', { body: { ...payload, requestId: pendingPayment.requestId } });
      pendingPayment = null; form.reset(); dialog.close(); toast('Payment recorded'); await render();
    } catch (err) { toast(err.message, true); }
    finally { button.disabled = false; }
  };
  return { render };
})();

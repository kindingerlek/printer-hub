const Finance = (() => {
  const $ = (id) => document.getElementById(id);
  const money = (cents) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);
  let offset = 0;
  let pendingPayment = null;
  async function page(append = false) {
    const rows = await api(`/api/statement?offset=${offset}`);
    if (!append) $('finance-rows').replaceChildren();
    for (const row of rows) {
      const tr = document.createElement('tr');
      for (const value of [new Date(row.createdAt).toLocaleString('pt-BR'), ({ expense: 'Despesa comum', payment: 'Pagamento', reversal: 'Estorno' })[row.kind] || row.kind, row.description, money(row.cents)]) {
        const td = document.createElement('td'); td.textContent = value; tr.append(td);
      }
      tr.children[2].append(document.createElement('br'), Object.assign(document.createElement('small'), { textContent: row.id }));
      $('finance-rows').append(tr);
    }
    offset += rows.length;
    $('finance-more').hidden = rows.length < 100;
  }
  async function render() {
    try {
      offset = 0;
      const balance = await api('/api/balance');
      $('finance-balance').textContent = money(balance.cents);
      await page();
      const admin = document.body.dataset.role === 'admin';
      $('finance-admin').hidden = !admin;
      if (admin) {
        const users = await api('/api/users');
        $('finance-payment').elements.userId.replaceChildren(...users.map((user) => new Option(user.username, user.id)));
        $('finance-reversal').elements.userId.replaceChildren(...users.map((user) => new Option(user.username, user.id)));
        $('finance-review-user').replaceChildren(...users.map((user) => new Option(user.username, user.id)));
        $('finance-members').replaceChildren(...users.map((user) => {
          const label = document.createElement('label'); label.textContent = user.username + ' ';
          const input = document.createElement('input'); input.name = user.id; input.inputMode = 'decimal'; input.placeholder = 'Peso';
          label.append(input); return label;
        }));
        await review();
      }
    } catch (err) { toast(err.message, true); }
  }
  $('finance-more').onclick = () => page(true).catch((err) => toast(err.message, true));
  async function review() {
    const userId = $('finance-review-user').value;
    if (!userId) return;
    const result = await api(`/api/member-statement/${encodeURIComponent(userId)}`);
    const box = $('finance-review'); box.replaceChildren();
    box.append(Object.assign(document.createElement('p'), { textContent: `Saldo: ${money(result.balance)}` }));
    for (const entry of result.entries) box.append(Object.assign(document.createElement('p'), { textContent: `${entry.description} · ${money(entry.cents)} · ${entry.id}` }));
  }
  $('finance-review-user').onchange = () => review().catch((err) => toast(err.message, true));
  const pending = new Map();
  async function submit(form, endpoint, payload) {
    const fingerprint = JSON.stringify(payload);
    let request = pending.get(form);
    if (!request || request.fingerprint !== fingerprint) { request = { fingerprint, requestId: crypto.randomUUID() }; pending.set(form, request); }
    const button = form.querySelector('button'); button.disabled = true;
    try {
      await api(endpoint, { body: { ...payload, requestId: request.requestId } });
      pending.delete(form); form.reset(); toast('Lançamento registrado'); await render();
    } catch (err) { toast(err.message, true); }
    finally { button.disabled = false; }
  }
  $('finance-expense').onsubmit = (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const members = [...$('finance-members').querySelectorAll('input')].filter((input) => input.value.trim()).map((input) => ({ id: input.name, weight: input.value.trim().replace(',', '.') }));
    submit(form, '/api/expenses', { description: form.elements.description.value, totalCents: Number(form.elements.cents.value), members });
  };
  $('finance-reversal').onsubmit = (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    submit(form, '/api/financial-entries', { userId: form.elements.userId.value, kind: 'reversal', originalId: form.elements.originalId.value.trim(), description: form.elements.description.value });
  };
  $('finance-payment').onsubmit = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const payload = { userId: form.elements.userId.value, kind: 'payment', cents: Number(form.elements.cents.value), description: form.elements.description.value };
    const fingerprint = JSON.stringify(payload);
    if (!pendingPayment || pendingPayment.fingerprint !== fingerprint) pendingPayment = { fingerprint, requestId: crypto.randomUUID() };
    const button = form.querySelector('button'); button.disabled = true;
    try {
      await api('/api/financial-entries', { body: { ...payload, requestId: pendingPayment.requestId } });
      pendingPayment = null; form.reset(); toast('Pagamento registrado'); await render();
    } catch (err) { toast(err.message, true); }
    finally { button.disabled = false; }
  };
  return { render };
})();

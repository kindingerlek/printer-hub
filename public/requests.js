const Requests = (() => {
  const list = document.getElementById('request-list');
  const form = document.getElementById('request-form');
  const labels = { pending: 'In review', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' };
  const el = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
  const encodeFile = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader(); reader.onload = () => resolve(reader.result.split(',')[1]); reader.onerror = () => reject(new Error('Could not read the file')); reader.readAsDataURL(file);
  });
  function setupDropZone(zone, input) {
    const name = zone.querySelector('.request-drop-name');
    input.addEventListener('change', () => { name.textContent = input.files[0]?.name || ''; });
    for (const event of ['dragenter', 'dragover']) zone.addEventListener(event, (e) => { e.preventDefault(); zone.classList.add('over'); });
    for (const event of ['dragleave', 'drop']) zone.addEventListener(event, (e) => { e.preventDefault(); zone.classList.remove('over'); });
    zone.addEventListener('drop', (e) => {
      if (e.dataTransfer.files.length !== 1) return toast('Choose one file', true);
      input.files = e.dataTransfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
  setupDropZone(form.querySelector('.request-drop'), form.elements.file);
  let thumbnailWork = Promise.resolve();
  function showThumbnail(item, container) {
    if (!/\.(stl|obj|3mf)$/i.test(item.fileName)) return;
    thumbnailWork = thumbnailWork.then(async () => {
      if (!container.isConnected) return;
      if (!window.Preview && document.readyState !== 'complete') await new Promise((resolve) => window.addEventListener('load', resolve, { once: true }));
      if (!window.Preview || !container.isConnected) return;
      try {
        const blob = await window.Preview.thumbnail({ id: item.id, name: item.fileName, url: `/api/print-requests/${encodeURIComponent(item.id)}/file?version=${item.version}` });
        if (!container.isConnected) return;
        const image = document.createElement('img');
        const src = URL.createObjectURL(blob);
        image.onload = image.onerror = () => URL.revokeObjectURL(src);
        image.alt = `Preview of ${item.fileName}`;
        image.src = src;
        container.removeAttribute('aria-label');
        container.replaceChildren(image);
      } catch { /* Keep the file placeholder when a preview is unavailable. */ }
    }).catch(() => {});
  }
  async function render() {
    try {
      const [items, account, queue] = await Promise.all([api('/api/print-requests'), api('/api/auth/me'), api('/api/print-requests/queue')]);
      document.getElementById('request-create-panel').hidden = account.user.role === 'viewer';
      renderQueue(queue, account.user);
      list.replaceChildren();
      if (!items.length) list.append(el('p', 'No requests yet.'));
      for (const item of items) {
        const section = document.createElement('article'); section.className = 'request-card';
        const header = document.createElement('div'); header.className = 'request-card-head';
        const thumb = el('div', 'No preview'); thumb.className = 'request-thumb';
        const info = document.createElement('div'); info.className = 'request-info';
        const title = el('h4', item.title); title.className = 'request-title';
        const meta = document.createElement('div'); meta.className = 'request-meta';
        const status = el('span', labels[item.status]); status.className = 'request-status'; status.dataset.status = item.status;
        meta.append(status, el('span', `Version ${item.version}`), el('time', new Date(item.createdAt).toLocaleString()));
        const link = el('a', item.fileName); link.className = 'request-file'; link.href = `/api/print-requests/${encodeURIComponent(item.id)}/file`;
        info.append(title, meta, link);
        if (item.notes) { const notes = el('p', item.notes); notes.className = 'request-notes'; info.append(notes); }
        if (item.decisionReason) { const reason = el('p', `Reason: ${item.decisionReason}`); reason.className = 'request-notes'; info.append(reason); }
        header.append(thumb, info); section.append(header);
        showThumbnail(item, thumb);
        const history = document.createElement('details'); history.className = 'request-history'; history.append(el('summary', 'Version history'));
        history.ontoggle = async () => {
          if (!history.open || history.dataset.loaded) return;
          try {
            const versions = await api(`/api/print-requests/${encodeURIComponent(item.id)}/history`);
            for (const v of versions) history.append(el('p', `Version ${v.version} · ${v.fileName} · ${v.decision ? labels[v.decision] : 'No decision'}${v.decisionReason ? ` · ${v.decisionReason}` : ''} · SHA-256 ${v.fileSha256}`));
            history.dataset.loaded = 'true';
          } catch (err) { toast(err.message, true); }
        };
        section.append(history);
        if (item.ownerId === account.user.id && account.user.role !== 'viewer' && item.status !== 'cancelled') {
          const change = document.createElement('form'); change.className = 'form request-replace';
          const label = document.createElement('label'); label.className = 'dropzone small request-drop';
          const input = document.createElement('input'); input.type = 'file'; input.required = true;
          const hint = el('span', 'Replacing the file requires a new approval'); hint.className = 'dlg-hint';
          const name = el('span', ''); name.className = 'request-drop-name'; name.setAttribute('aria-live', 'polite');
          label.append(input, el('strong', 'Drop a file or click to choose'), hint, name);
          setupDropZone(label, input);
          const button = el('button', 'Submit new version'); button.className = 'btn small'; button.type = 'submit';
          change.append(label, button);
          change.onsubmit = async (event) => {
            event.preventDefault();
            const file = input.files[0];
            if (!file || !file.size || file.size > 20 * 1024 * 1024) return toast('Choose a file up to 20 MiB', true);
            button.disabled = true;
            try {
              await api(`/api/print-requests/${encodeURIComponent(item.id)}/file`, { method: 'PUT', body: { version: item.version, fileName: file.name, fileBase64: await encodeFile(file) } });
              toast('New version submitted for review'); await render();
            } catch (err) { toast(err.message, true); button.disabled = false; }
          };
          section.append(change);
        }
        if (item.ownerId === account.user.id && account.user.role !== 'viewer' && ['pending', 'approved'].includes(item.status)) {
          const cancel = el('button', 'Cancel request'); cancel.type = 'button'; cancel.className = 'btn small ghost danger request-cancel';
          cancel.onclick = async () => {
            if (!confirm('Cancel this request?')) return;
            cancel.disabled = true;
            try { await api(`/api/print-requests/${encodeURIComponent(item.id)}/cancel`, { body: { version: item.version } }); toast('Request cancelled'); await render(); }
            catch (err) { toast(err.message, true); cancel.disabled = false; }
          };
          section.append(cancel);
        }
        if (item.status === 'pending' && ['admin', 'operator'].includes(account.user.role)) {
          const decision = document.createElement('form'); decision.className = 'form request-decision';
          const label = el('label', 'Reason (required for rejection)');
          const reason = document.createElement('input'); reason.maxLength = 1000; label.append(reason); decision.append(label);
          const actions = document.createElement('div'); actions.className = 'request-decision-actions';
          for (const [value, title] of [['approved', 'Approve'], ['rejected', 'Reject']]) {
            const button = el('button', title); button.type = 'button'; button.className = value === 'approved' ? 'btn primary' : 'btn danger';
            button.onclick = async () => {
              button.disabled = true;
              try { await api(`/api/print-requests/${encodeURIComponent(item.id)}/decision`, { body: { decision: value, reason: reason.value, version: item.version } }); toast('Decision recorded'); await render(); }
              catch (err) { toast(err.message, true); button.disabled = false; }
            };
            actions.append(button);
          }
          decision.append(actions);
          section.append(decision);
        }
        list.append(section);
      }
    } catch (err) { toast(err.message, true); }
  }
  function renderQueue(queue, user) {
    const box = document.getElementById('request-queue');
    const reason = document.getElementById('request-queue-reason');
    const operator = ['admin', 'operator'].includes(user.role);
    document.getElementById('request-queue-reason-label').hidden = !operator || queue.items.length < 2;
    box.replaceChildren();
    if (!queue.items.length) box.append(el('p', 'No approved requests in the queue.'));
    queue.items.forEach((item, index) => {
      const row = document.createElement('p');
      row.append(document.createTextNode(`${item.position}. ${item.title || 'Another member’s request'}${item.mine ? ' (yours)' : ''} `));
      if (operator) for (const [delta, text] of [[-1, 'Move up'], [1, 'Move down']]) {
        const button = el('button', text); button.type = 'button'; button.className = 'btn small';
        button.disabled = index + delta < 0 || index + delta >= queue.items.length;
        button.onclick = async () => {
          if (!reason.value.trim()) return toast('Enter a reason for reordering', true);
          const order = queue.items.map((entry) => entry.id);
          [order[index], order[index + delta]] = [order[index + delta], order[index]];
          button.disabled = true;
          try { await api('/api/print-requests/queue', { method: 'PUT', body: { revision: queue.revision, order, reason: reason.value } }); reason.value = ''; await render(); }
          catch (err) { toast(err.message, true); await render(); }
        };
        row.append(button);
      }
      box.append(row);
    });
  }
  form.onsubmit = async (event) => {
    event.preventDefault();
    const file = form.elements.file.files[0];
    if (!file || !file.size || file.size > 20 * 1024 * 1024) return toast('Choose a file up to 20 MiB', true);
    const button = form.querySelector('button'); button.disabled = true;
    try {
      const encoded = await encodeFile(file);
      await api('/api/print-requests', { body: { title: form.elements.title.value, notes: form.elements.notes.value, fileName: file.name, fileBase64: encoded } });
      form.reset(); form.querySelector('.request-drop-name').textContent = ''; toast('Request submitted'); await render();
    } catch (err) { toast(err.message, true); }
    finally { button.disabled = false; }
  };
  return { render };
})();

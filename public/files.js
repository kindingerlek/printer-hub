// Printer files, uploads, the print dialog (filament slot mapping) and the
// hub's file library. Uses api(), toast() and cards from app.js.
const Files = (() => {
  let library = [];
  let folders = [];
  let info = { mine: [], shared: [], names: {} };
  const enc = encodeURIComponent;
  const t = (key, values) => window.HubTranslate ? window.HubTranslate(key, values) : key.replace(/{{(\w+)}}/g, (_, name) => values?.[name] ?? '');
  const printerName = (id) => cards.get(id)?.state.name || id;

  // Raw-body upload with progress (XHR, since fetch has no upload progress).
  function upload(url, file, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      onProgress?.({ percent: 0, message: t('Uploading {{file}}…', { file: file.name }) });
      xhr.upload.onprogress = (e) => {
        if (!e.lengthComputable) return;
        const percent = Math.round((e.loaded / e.total) * 100);
        onProgress?.({ percent, message: percent < 100 ? t('Uploading {{file}}… {{percent}}%', { file: file.name, percent }) : t('Sending {{file}} on…', { file: file.name }) });
      };
      xhr.onload = () => {
        onProgress?.(null);
        let body = {};
        try { body = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
        if (xhr.status >= 200 && xhr.status < 300) resolve(body);
        else reject(new Error(body.error ? t(body.error) : t('Upload failed ({{status}})', { status: xhr.status })));
      };
      xhr.onerror = () => { onProgress?.(null); reject(new Error(t('Upload failed: network error'))); };
      xhr.open('POST', url);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.send(file);
    });
  }

  // ---- Files on a printer ---------------------------------------------------

  function openPrinterFiles(printerId) {
    window.dispatchEvent(new CustomEvent('hub:open-printer-files', { detail: { printerId, printerName: printerName(printerId), library: library.map(({ id, name, previousNames, thumb, version }) => ({ id, name, previousNames, thumb, version })) } }));
  }

  // Control and the React file picker share the same upload and slicing flow.
  async function uploadToPrinter(file, printerId, opts = {}) {
    try {
      const res = await upload(`/api/printers/${enc(printerId)}/upload?name=${enc(file.name)}`, file, opts.onProgress);
      if (res.model) {
        window.dispatchEvent(new Event('hub:close-printer-files'));
        const item = library.find((i) => i.id === res.libraryId) || { id: res.libraryId, name: res.file };
        toast(t('{{file}} is a model. Saved to the library; slice it to print.', { file: res.file }));
        if (slicer.available) setTimeout(() => openSlice(item, printerId), 0);
      } else {
        toast(t('Sent {{file}} to {{printer}}', { file: res.file, printer: printerName(printerId) }));
        if (opts.print) {
          window.dispatchEvent(new Event('hub:close-printer-files'));
          setTimeout(() => openPrint(printerId, res.file), 0);
        } else window.dispatchEvent(new Event('hub:refresh-printer-files'));
      }
      return true;
    } catch (err) { toast(err.message, true); return false; }
  }

  window.PrinterFilesBridge = { uploadToPrinter, openPrint };

  // ---- Print dialog -----------------------------------------------------------

  function openPrint(printerId, file) {
    const libraryItem = library.find((item) => item.name === file || item.previousNames?.includes(file));
    window.dispatchEvent(new CustomEvent('hub:open-print', { detail: { printerId, printerName: printerName(printerId), file, libraryItem: libraryItem ? { id: libraryItem.id, name: libraryItem.name } : null } }));
  }

  // ---- Library ----------------------------------------------------------------

  const MAX_MODEL_THUMB = 100 * 1024 * 1024;
  const modelThumbsTried = new Set();
  let drawingModel = false;

  async function drawNextModelThumb() {
    if (drawingModel || !window.Preview?.thumbnail) return;
    if (location.hash.split('/')[0] !== '#library') return;
    const m = library.find((i) => i.kind === 'model' && i.can?.edit && !i.thumb && !modelThumbsTried.has(`${i.id}:${i.version}`) && window.Preview.supports(i.name) && i.size <= MAX_MODEL_THUMB);
    if (!m) return;
    drawingModel = true;
    modelThumbsTried.add(`${m.id}:${m.version}`);
    try {
      const body = await window.Preview.thumbnail(m);
      const res = await fetch(`/api/library/${enc(m.id)}/thumb?version=${m.version}`, { method: 'POST', headers: { 'Content-Type': 'image/png' }, body });
      if (!res.ok) throw new Error(`status ${res.status}`);
    } catch (err) {
      console.warn(`No preview for ${m.name}: ${err.message}`);
    }
    drawingModel = false;
    drawNextModelThumb();
  }

  // The picture, large. For files with no 3D preview.
  function showImage(item) {
    const source = item.thumb ? item : library.find((s) => s.modelId === item.id && s.thumb);
    if (!source) return toast(t('No preview for {{name}}', { name: item.name }), true);
    window.dispatchEvent(new CustomEvent('hub:picture', { detail: { name: item.name, id: source.id, version: source.version } }));
  }

  let slicer = { available: false, printers: [] };

  async function refreshSlicer() {
    if (!window.HubCan?.('library:view')) return;
    try { slicer = await api('/api/slicer'); } catch { slicer = { available: false, printers: [] }; }
    window.dispatchEvent(new Event('hub:library'));
  }

  function openSlice(model, preferredPrinter) {
    window.dispatchEvent(new CustomEvent('hub:slice', { detail: { model, preferredPrinter } }));
  }

  function renderLibrary() { drawNextModelThumb(); }
  function setLibrary(items) { library = items; storageInfo(true).catch(() => {}); window.dispatchEvent(new Event('hub:library')); drawNextModelThumb(); }
  function setFolders(list) { folders = list; window.dispatchEvent(new Event('hub:library')); }
  function setInfo(value) { info = value; window.dispatchEvent(new Event('hub:library')); }

  window.LibraryBridge = {
    snapshot: () => ({ library, folders, info, slicer }),
    upload,
    slice: openSlice,
    preview: (item) => /\.(gcode|bgcode|3mf|stl)$/i.test(item.name) || /\.gcode\.3mf$/i.test(item.name) ? window.Preview.open(item) : showImage(item),
    supportsPreview: (name) => !!window.Preview?.supports(name),
    refreshPreviews: drawNextModelThumb,
  };
  // Once the user is known, and again every minute.
  window.addEventListener('hub:chrome', function first() { if (!window.HubChrome.snapshot().user) return; window.removeEventListener('hub:chrome', first); refreshSlicer(); });
  document.addEventListener('DOMContentLoaded', () => { refreshSlicer(); setInterval(refreshSlicer, 60000); });
  return { openPrinterFiles, openPrint, setLibrary, setFolders, setInfo, renderLibrary, uploadToPrinter, showImage };
})();

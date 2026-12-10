// Keep the legacy printer cards informed until those cards move to React.
const Timelapses = (() => {
  let items = [];
  const recording = (printerId) => items.some((item) => item.printerId === printerId && item.status === 'recording');
  function setAll(list) {
    items = list;
    window.dispatchEvent(new CustomEvent('hub:timelapses', { detail: list }));
  }
  return { setAll, recording };
})();

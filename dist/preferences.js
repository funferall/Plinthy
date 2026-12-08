// Apply display preferences before the first paint, including on shared exhibition links.
(() => {
  const choices = { theme: ['light', 'dark'], studio: ['lighttable', 'catalogue', 'intake'] };
  const root = document.documentElement;
  for (const [name, values] of Object.entries(choices)) {
    let value;
    try { value = localStorage.getItem('plinthy.pref.' + name); } catch {}
    root.dataset[name] = values.includes(value) ? value :
      name === 'theme' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : values[0];
  }
  document.addEventListener('change', event => {
    const input = event.target;
    const name = input.dataset.preference;
    if (!choices[name]?.includes(input.value)) return;
    root.dataset[name] = input.value;
    try { localStorage.setItem('plinthy.pref.' + name, input.value); } catch {}
    document.dispatchEvent(new CustomEvent('plinthy-preference', {detail:name}));
  });
})();

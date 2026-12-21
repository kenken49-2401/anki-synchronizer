(() => {
  const key = 'review-test-app:theme';
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const meta = document.querySelector('meta[name="theme-color"]');
  let mode = 'auto';
  try {
    const saved = localStorage.getItem(key);
    if (saved === 'dark' || saved === 'light') mode = saved;
  } catch { /* The switch also works when browser storage is blocked. */ }

  function apply() {
    const dark = mode === 'auto' ? system.matches : mode === 'dark';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    meta.content = dark ? '#14191f' : '#f0faff';
  }

  apply();
  system.addEventListener('change', apply);
  document.addEventListener('DOMContentLoaded', () => {
    const picker = document.querySelector('#theme-picker');
    picker.value = mode;
    picker.addEventListener('change', () => {
      mode = picker.value;
      apply();
      try {
        if (mode === 'auto') localStorage.removeItem(key);
        else localStorage.setItem(key, mode);
      } catch { /* Keep the current choice for this page. */ }
    });
  });
})();

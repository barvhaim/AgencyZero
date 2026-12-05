
(() => {
  const STORAGE_KEY = 'agencyzero-theme';
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const select = document.getElementById('themeSelect');

  function getPreference() {
    return localStorage.getItem(STORAGE_KEY) || 'system';
  }

  function applyTheme(preference) {
    const effectiveTheme =
      preference === 'system'
        ? (media.matches ? 'dark' : 'light')
        : preference;

    document.documentElement.dataset.theme = effectiveTheme;

    if (select) {
      select.value = preference;
    }
  }

  function updateTheme(preference) {
    localStorage.setItem(STORAGE_KEY, preference);
    applyTheme(preference);
  }

  applyTheme(getPreference());

  select?.addEventListener('change', () => {
    updateTheme(select.value);
  });

  media.addEventListener('change', () => {
    if (getPreference() === 'system') {
      applyTheme('system');
    }
  });
})();

// Runs before the renderer and styles, including on the file:// desktop entry.
// Keep the preference local to this client, never in the shared project.
(function () {
  var key = 'quick-interface.theme';
  function apply(value) {
    var theme = value === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    window.dispatchEvent(new Event('quick-interface:theme-change'));
  }
  if (document.documentElement.dataset.fixedTheme === 'light') {
    apply('light');
    return;
  }
  try { apply(localStorage.getItem(key)); } catch (_) { apply('light'); }
  window.addEventListener('storage', function (event) {
    if (event.key === key || event.key === null) apply(event.newValue);
  });
})();

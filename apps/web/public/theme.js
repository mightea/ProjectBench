// Runs before first paint so the page doesn't flash the wrong theme. A file, not an inline
// script, so the Content-Security-Policy can stay at script-src 'self'.
try {
  var theme = localStorage.getItem('projectbench-theme');
  var dark = theme === 'dark' || (theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
} catch (e) {}

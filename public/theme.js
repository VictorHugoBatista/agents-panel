try {
  const savedTheme =
    localStorage.getItem('agents-panel-theme') ||
    localStorage.getItem('agentes-panel-theme');
  if (savedTheme === 'light') {
    document.documentElement.dataset.theme = 'light';
  }
} catch (e) {}

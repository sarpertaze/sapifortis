void (async () => {
  const stored = await chrome.storage.local.get({ visits: 0 });
  const visits = stored.visits + 1;
  await chrome.storage.local.set({ visits });
  document.documentElement.dataset.localMarker = chrome.runtime.id;
  document.documentElement.dataset.localVisits = String(visits);
})();

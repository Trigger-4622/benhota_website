// Runs before the page is drawn, so the light theme doesn't flash dark first.
(function () {
	var saved = null;
	try { saved = localStorage.getItem('benhota_theme'); } catch (e) { /* storage is off */ }
	document.documentElement.dataset.theme = saved === 'light' ? 'light' : 'dark';
})();

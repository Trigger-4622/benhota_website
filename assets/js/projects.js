// Lists the folders in /projects/. A new folder shows up by itself after a push.
// Its optional meta.json gives the name and description.
(function () {
	'use strict';
	// Shown if GitHub can't be asked for the current list.
	var known = ['Enrique', 'Medical-Info-For-Garmin', 'Nehoran-Sticker-Translate'];

	function item(folder) {
		return fetch(folder + '/meta.json').then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; }).then(function (meta) {
			var a = document.createElement('a'), text = document.createElement('span'), name = document.createElement('b'), about = document.createElement('small');
			a.className = 'item';
			a.href = folder + '/';
			name.textContent = meta.name || folder.replace(/[-_]/g, ' ');
			about.textContent = meta.description || '';
			text.append(name, about);
			a.append(text);
			return a;
		});
	}

	fetch('https://api.github.com/repos/Trigger-4622/benhota_website/contents/projects').then(function (r) {
		if (!r.ok) throw new Error('GitHub answered ' + r.status);
		return r.json();
	}).then(function (all) {
		return all.filter(function (f) { return f.type === 'dir'; }).map(function (f) { return f.name; });
	}).catch(function () { return known; }).then(function (folders) {
		return Promise.all(folders.map(item));
	}).then(function (items) {
		var list = document.getElementById('list');
		list.replaceChildren.apply(list, items);
	});
})();

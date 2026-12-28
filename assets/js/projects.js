// Lists the folders in /projects/. A new folder shows up by itself after a push.
// Its optional meta.json gives the name and description.
(function () {
	'use strict';
	// Shown if GitHub can't be asked for the current list.
	var known = ['Enrique', 'Medical-Info-For-Garmin', 'Nehoran-Sticker-Translate'];

	function item(folder) {
		return fetch(folder + '/meta.json').then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; }).then(function (meta) {
			var a = document.createElement('a'), name = document.createElement('h2'), about = document.createElement('p'), tags = document.createElement('div'), arrow = document.createElement('span');
			a.className = 'project-card';
			a.href = folder + '/';
			name.textContent = meta.name || folder.replace(/[-_]/g, ' ');
			about.textContent = meta.description || '';
			tags.className = 'tags';
			(meta.tags || []).forEach(function (t) {
				var tag = document.createElement('span');
				tag.className = 'tag'; tag.textContent = t;
				tags.append(tag);
			});
			arrow.className = 'card-arrow'; arrow.textContent = '→';
			a.append(name, about, tags, arrow);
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
		var grid = document.getElementById('grid');
		grid.replaceChildren.apply(grid, items);
		document.getElementById('status').textContent = items.length + ' projects';
	});
})();

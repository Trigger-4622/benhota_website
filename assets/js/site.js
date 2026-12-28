// Page basics: panels, search, clock, weather, to-do list and notes.
(function () {
	'use strict';
	var cfg = window.BH_CONFIG;
	var $ = function (id) { return document.getElementById(id); };

	var store = {
		get: function (key) { try { return localStorage.getItem(key); } catch (e) { return null; } },
		set: function (key, value) { try { localStorage.setItem(key, value); return true; } catch (e) { return false; } },
		remove: function (key) { try { localStorage.removeItem(key); } catch (e) { /* storage is off */ } }
	};

	// Writes text into every element marked data-out="name".
	function out(name, text, tone) {
		document.querySelectorAll('[data-out="' + name + '"]').forEach(function (el) {
			el.textContent = text;
			if (tone) {
				el.className = el.className.replace(/\bis-\w+/g, '').trim() + ' is-' + tone;
				el.hidden = !text;
			}
		});
	}

	// Fills a container with small "label: value" boxes. Items without a value are skipped.
	function stats(el, items) {
		el.replaceChildren.apply(el, items.filter(function (i) { return i[1] !== null && i[1] !== undefined && i[1] !== ''; }).map(function (i) {
			var box = document.createElement('div'), label = document.createElement('span'), value = document.createElement('b');
			label.textContent = i[0]; value.textContent = i[1];
			box.append(label, value);
			return box;
		}));
	}

	var scripts = {};
	function loadScript(src) {
		if (!scripts[src]) {
			scripts[src] = new Promise(function (resolve, reject) {
				var s = document.createElement('script');
				s.src = src;
				s.onload = resolve;
				s.onerror = function () { delete scripts[src]; s.remove(); reject(new Error('Could not load ' + src)); };
				document.head.appendChild(s);
			});
		}
		return scripts[src];
	}

	window.BH = { $: $, store: store, out: out, stats: stats, loadScript: loadScript };

	// ── Panels ──
	var order = ['printer', 'radiation', 'home', 'weather', 'todos', 'notes', 'house', 'network', 'about'];
	// Links to the old page's sections keep working.
	var oldNames = { 'Home_Assistant': 'home', '3D_Printer': 'printer', 'house3d': 'house' };

	function openPanel(id) {
		id = oldNames[id] || id;
		if (order.indexOf(id) < 0) return;
		document.querySelectorAll('dialog[open]').forEach(function (d) { d.close(); });
		$(id).showModal();
	}
	document.querySelectorAll('[data-panel]').forEach(function (el) {
		el.addEventListener('click', function () { openPanel(el.dataset.panel); });
	});
	document.querySelectorAll('dialog').forEach(function (d) {
		d.addEventListener('click', function (e) {
			if (e.target === d || e.target.closest('[data-close]')) d.close();
		});
	});
	function openFromHash() { openPanel(location.hash.slice(1)); }
	window.addEventListener('hashchange', openFromHash);
	openFromHash();

	// ── Search ──
	var commands = [
		['3D printer', '1', 'printer bambu p2s מדפסת'], ['Radiation', '2', 'geiger radmon קרינה'], ['Home Assistant', '3', 'lights בית חכם'],
		['Weather', '4', 'forecast מזג אוויר'], ['To-do list', '5', 'tasks משימות'], ['Notes', '6', 'הערות'],
		['Our house in 3D', '7', 'model בית'], ['Connection', '8', 'network sign out status'], ['About', '9', 'shortcuts']
	].map(function (c, i) { return { label: c[0], key: c[1], words: c[2], run: function () { openPanel(order[i]); } }; });
	commands.push({ label: 'Projects', key: '', words: 'enrique garmin פרויקטים', run: function () { location.href = 'projects/'; } });
	commands.push({ label: 'Light or dark', key: '', words: 'theme mode', run: switchTheme });

	var picked = 0;
	function mark() {
		Array.prototype.forEach.call($('results').children, function (b, i) { b.classList.toggle('on', i === picked); });
	}
	function showResults() {
		var q = $('search-input').value.trim().toLowerCase();
		picked = 0;
		$('results').replaceChildren.apply($('results'), commands.filter(function (c) {
			return (c.label + ' ' + c.words).toLowerCase().indexOf(q) >= 0;
		}).map(function (c) {
			var b = document.createElement('button'), key = document.createElement('span');
			b.textContent = c.label; key.textContent = c.key; key.className = 'soft';
			b.appendChild(key);
			b.addEventListener('click', function () { $('search').close(); c.run(); });
			return b;
		}));
		mark();
	}
	function openSearch() {
		document.querySelectorAll('dialog[open]').forEach(function (d) { d.close(); });
		$('search-input').value = '';
		showResults();
		$('search').showModal();
	}
	$('search-btn').addEventListener('click', openSearch);
	$('search-input').addEventListener('input', showResults);
	$('search-input').addEventListener('keydown', function (e) {
		var n = $('results').children.length;
		if (!n) return;
		if (e.key === 'ArrowDown') picked = (picked + 1) % n;
		else if (e.key === 'ArrowUp') picked = (picked + n - 1) % n;
		else if (e.key === 'Enter') { e.preventDefault(); $('results').children[picked].click(); return; }
		else return;
		e.preventDefault();
		mark();
	});
	document.addEventListener('keydown', function (e) {
		if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openSearch(); return; }
		if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
		if (/^[1-9]$/.test(e.key)) openPanel(order[e.key - 1]);
	});

	// ── Theme ──
	function switchTheme() {
		var next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
		document.documentElement.dataset.theme = next;
		store.set('benhota_theme', next);
	}
	$('theme-btn').addEventListener('click', switchTheme);
	$('theme-btn-2').addEventListener('click', switchTheme);

	// ── Clock and greeting ──
	function tick() {
		var now = new Date(), h = now.getHours();
		$('greeting').textContent = h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : h < 21 ? 'Good evening' : 'Good night';
		$('date').textContent = now.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }) + ' · ' +
			now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
	}
	tick();
	setInterval(tick, 10000);

	// ── Visits and quote ──
	var visits = (parseInt(store.get('benhota_visit_count'), 10) || 0) + 1;
	var last = parseInt(store.get('benhota_last_visit'), 10);
	store.set('benhota_visit_count', visits);
	store.set('benhota_last_visit', Date.now());
	$('visits').textContent = 'Visits from this device: ' + visits + (last ? '. Last one: ' + new Date(last).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '') + '.';

	var quotes = [
		['The best way to predict the future is to invent it.', 'Alan Kay'],
		['Talk is cheap. Show me the code.', 'Linus Torvalds'],
		['First, solve the problem. Then, write the code.', 'John Johnson'],
		['Any sufficiently advanced technology is indistinguishable from magic.', 'Arthur C. Clarke'],
		['Home is not a place, it\'s a feeling.', 'Cecelia Ahern'],
		['Make it work, make it right, make it fast.', 'Kent Beck'],
		['The home should be the treasure chest of living.', 'Le Corbusier']
	];
	var today = quotes[Math.floor(Date.now() / 86400000) % quotes.length];
	$('quote').textContent = today[0];
	$('quote-by').textContent = today[1];

	// ── Weather (Open-Meteo, no key needed) ──
	var codes = {
		0: ['☀️', 'Clear'], 1: ['🌤️', 'Mostly clear'], 2: ['⛅', 'Partly cloudy'], 3: ['☁️', 'Cloudy'], 45: ['🌫️', 'Fog'], 48: ['🌫️', 'Fog'],
		51: ['🌦️', 'Light drizzle'], 53: ['🌦️', 'Drizzle'], 55: ['🌧️', 'Heavy drizzle'], 56: ['🌧️', 'Icy drizzle'], 57: ['🌧️', 'Icy drizzle'],
		61: ['🌧️', 'Light rain'], 63: ['🌧️', 'Rain'], 65: ['🌧️', 'Heavy rain'], 66: ['🌧️', 'Icy rain'], 67: ['🌧️', 'Icy rain'],
		71: ['🌨️', 'Light snow'], 73: ['🌨️', 'Snow'], 75: ['🌨️', 'Heavy snow'], 77: ['🌨️', 'Snow'],
		80: ['🌧️', 'Showers'], 81: ['🌧️', 'Showers'], 82: ['🌧️', 'Heavy showers'], 85: ['🌨️', 'Snow showers'], 86: ['🌨️', 'Snow showers'],
		95: ['⛈️', 'Thunderstorm'], 96: ['⛈️', 'Hail storm'], 99: ['⛈️', 'Hail storm']
	};
	var place = cfg.weather;
	function weather() {
		var url = 'https://api.open-meteo.com/v1/forecast?latitude=' + place.lat + '&longitude=' + place.lon +
			'&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m' +
			'&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=5&timezone=auto';
		return fetch(url).then(function (r) {
			if (!r.ok) throw new Error('weather ' + r.status);
			return r.json();
		}).then(function (d) {
			var c = d.current, now = codes[c.weather_code] || ['', ''];
			out('w-place', place.name);
			out('w-temp', Math.round(c.temperature_2m) + '°');
			out('w-desc', now[0] + ' ' + now[1]);
			stats($('w-stats'), [['Feels like', Math.round(c.apparent_temperature) + '°'], ['Humidity', c.relative_humidity_2m + '%'], ['Wind', Math.round(c.wind_speed_10m) + ' km/h']]);
			$('w-days').replaceChildren.apply($('w-days'), d.daily.time.map(function (day, i) {
				var el = document.createElement('div'), name = document.createElement('small'), icon = document.createElement('span'), temp = document.createElement('div'), rain = document.createElement('small');
				name.textContent = i === 0 ? 'Today' : new Date(day + 'T12:00').toLocaleDateString('en-GB', { weekday: 'short' });
				icon.textContent = (codes[d.daily.weather_code[i]] || [''])[0];
				temp.textContent = Math.round(d.daily.temperature_2m_max[i]) + '° ' + Math.round(d.daily.temperature_2m_min[i]) + '°';
				var p = d.daily.precipitation_probability_max[i];
				rain.textContent = p === null ? '' : p + '% rain';
				el.append(name, icon, temp, rain);
				return el;
			}));
		}).catch(function () { out('w-desc', 'Weather isn\'t available right now'); });
	}
	function locate() {
		var b = $('w-locate');
		b.disabled = true; b.textContent = 'Finding you';
		navigator.geolocation.getCurrentPosition(function (p) {
			place = { lat: p.coords.latitude.toFixed(2), lon: p.coords.longitude.toFixed(2), name: 'Your location' };
			b.hidden = true;
			weather();
		}, function () { b.disabled = false; b.textContent = 'Couldn\'t find you. Try again'; }, { timeout: 8000 });
	}
	$('w-locate').addEventListener('click', locate);
	// Asks for the location only when someone presses the button, unless they already allowed it.
	if (navigator.permissions) {
		navigator.permissions.query({ name: 'geolocation' }).then(function (p) { if (p.state === 'granted') locate(); }, function () {});
	}
	if (!navigator.geolocation) $('w-locate').hidden = true;
	weather();
	setInterval(weather, 15 * 60000);

	// ── To-do list ──
	function todos() { try { return JSON.parse(store.get('benhota_todos')) || []; } catch (e) { return []; } }
	function saveTodos(list) { store.set('benhota_todos', JSON.stringify(list)); drawTodos(); }
	function drawTodos() {
		var list = todos(), left = list.filter(function (t) { return !t.done; }).length;
		out('t-count', list.length === 0 ? 'Nothing to do' : left === 0 ? 'All done' : left === 1 ? '1 thing to do' : left + ' things to do');
		$('todo-list').replaceChildren.apply($('todo-list'), list.map(function (t, i) {
			var li = document.createElement('li'), label = document.createElement('label'), box = document.createElement('input'), text = document.createElement('span'), del = document.createElement('button');
			box.type = 'checkbox'; box.checked = t.done;
			box.addEventListener('change', function () { var l = todos(); l[i].done = box.checked; saveTodos(l); });
			text.textContent = t.text; text.dir = 'auto'; if (t.done) text.className = 'done';
			label.append(box, text);
			del.className = 'icon-btn'; del.setAttribute('aria-label', 'Delete ' + t.text);
			del.innerHTML = '<svg><use href="#i-close"/></svg>';
			del.addEventListener('click', function () { var l = todos(); l.splice(i, 1); saveTodos(l); });
			li.append(label, del);
			return li;
		}));
	}
	function addTodo() {
		var text = $('todo-input').value.trim();
		if (!text) return;
		$('todo-input').value = '';
		saveTodos(todos().concat({ text: text, done: false }));
	}
	$('todo-add').addEventListener('click', addTodo);
	$('todo-input').addEventListener('keydown', function (e) { if (e.key === 'Enter') addTodo(); });
	drawTodos();

	// ── Notes ──
	var noteTimer;
	$('note').value = store.get('benhota_notepad') || '';
	function saveNote() {
		clearTimeout(noteTimer);
		$('note-status').textContent = store.set('benhota_notepad', $('note').value) ? 'Saved on this device.' : 'This browser won\'t let the page save. Copy your note somewhere else.';
	}
	$('note').addEventListener('input', function () { clearTimeout(noteTimer); noteTimer = setTimeout(saveNote, 400); });
	$('notes').addEventListener('close', saveNote);
	window.addEventListener('pagehide', function () { store.set('benhota_notepad', $('note').value); });
})();

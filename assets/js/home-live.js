// Live data from Home Assistant: printer, radiation, who's home, alerts.
// Each person signs in on Home Assistant's own login page. The page only reads; it never controls anything.
(function () {
	'use strict';
	var BH = window.BH, $ = BH.$, out = BH.out, cfg = window.BH_CONFIG, HASS = cfg.hassUrl;
	var TOKENS = 'benhota_ha_tokens';
	var states = {}, conn = null, auth = null, dose = null, history = null, historyFor = null, drawTimer = null, retryTimer = null;

	document.querySelectorAll('.h-link').forEach(function (a) { a.href = HASS; });
	$('p-link').href = HASS + cfg.printerDashboard;
	$('r-limits').textContent = 'Normal is usually around 0.1 µSv/h. Home Assistant sends an alert above ' + cfg.radiation.elevated + '.';
	if (cfg.radmonUser) {
		$('r-radmon').href = 'https://radmon.org/radmon.php?function=showuserpage&user=' + encodeURIComponent(cfg.radmonUser);
		$('r-links').hidden = false;
	}

	// ── Is Home Assistant up? ──
	// First a request it answers openly. If only an unreadable answer comes back, Cloudflare replied instead.
	function health() {
		out('ha-state', 'Checking', 'idle'); out('ha-why', ''); out('ha-ms', '–');
		var start = performance.now();
		var ask = function (r) { if (!r.ok) throw new Error('http ' + r.status); };
		return fetch(HASS + '/.well-known/oauth-authorization-server', { cache: 'no-store' }).then(ask).catch(function () {
			// Older versions keep the first one closed. This one does nothing when it's sent without a token.
			start = performance.now();
			return fetch(HASS + '/auth/revoke', { method: 'POST', body: new FormData() }).then(ask);
		}).then(function () {
			out('ha-state', 'Online', 'ok');
			out('ha-ms', Math.round(performance.now() - start) + ' ms');
			return 'online';
		}).catch(function () {
			return fetch(HASS, { mode: 'no-cors', cache: 'no-store' }).then(function () {
				out('ha-state', 'Not reachable', 'warn');
				out('ha-why', 'The address answers, but Home Assistant doesn\'t. It may be restarting, or you may be outside Israel, where access is blocked.');
				return 'blocked';
			}, function () {
				out('ha-state', 'Offline', 'bad');
				out('ha-why', 'Nothing answers at the house. Check your connection, then the internet at home.');
				return 'offline';
			});
		});
	}

	// ── Signing in ──
	function strip(text, button) {
		$('connect').hidden = !text;
		$('connect-text').textContent = text || '';
		$('connect-btn').hidden = !button;
		$('connect-btn').textContent = button || '';
		$('connect-btn').disabled = false;
	}
	function setLive(on, label) {
		out('live-state', label || (on ? 'On' : 'Off'));
		$('signout').hidden = !BH.store.get(TOKENS);
		['p', 'r'].forEach(function (k) { $(k + '-live').hidden = !on; $(k + '-off').hidden = on; });
	}
	function signedOut(message) {
		strip(message || 'Sign in with your Home Assistant account to see the printer, radiation and who\'s home.', 'Sign in');
		setLive(false);
	}
	function saveTokens(t) { if (t) BH.store.set(TOKENS, JSON.stringify(t)); else BH.store.remove(TOKENS); }
	function loadTokens() { try { return JSON.parse(BH.store.get(TOKENS)); } catch (e) { return null; } }

	var fromLogin = /[?&]auth_callback=/.test(location.search);

	function connect() {
		clearTimeout(retryTimer);
		$('connect-btn').disabled = true;
		out('live-state', 'Connecting');
		return BH.loadScript('assets/vendor/haws.umd.js').then(function () {
			// Goes to Home Assistant's login page if nobody is signed in on this device yet.
			return window.HAWS.getAuth({ hassUrl: HASS, limitHassInstance: true, saveTokens: saveTokens, loadTokens: loadTokens });
		}).then(function (a) {
			auth = a;
			return window.HAWS.createConnection({ auth: auth });
		}).then(function (c) {
			conn = c;
			strip(null);
			setLive(true);
			health();
			conn.addEventListener('disconnected', function () { strip('Lost the connection to home. Trying again.'); setLive(true, 'Reconnecting'); });
			conn.addEventListener('ready', function () { strip(null); setLive(true); loadHistory(); });
			conn.addEventListener('reconnect-error', function () { failed(window.HAWS.ERR_INVALID_AUTH); });
			window.HAWS.subscribeEntities(conn, function (s) {
				states = s;
				if (!drawTimer) drawTimer = setTimeout(function () { drawTimer = null; draw(); }, Object.keys(s).length && !dose ? 0 : 1000);
			});
		}).catch(failed).finally(function () {
			// Take the one-time login code out of the address bar.
			if (fromLogin) { window.history.replaceState(null, '', location.pathname); fromLogin = false; }
		});
	}

	function failed(error) {
		var H = window.HAWS;
		conn = null;
		return health().then(function (state) {
			if (H && state === 'online' && (error === H.ERR_INVALID_AUTH || error === H.ERR_INVALID_AUTH_CALLBACK)) {
				saveTokens(null);
				signedOut('Your sign-in has ended. Sign in again to see live data.');
				return;
			}
			// Home is unreachable, so keep the sign-in and try again later.
			setLive(false, 'Waiting');
			strip('Can\'t reach Home Assistant right now, so live data is off.', 'Try again');
			if (BH.store.get(TOKENS)) retryTimer = setTimeout(connect, 60000);
		});
	}

	$('connect-btn').addEventListener('click', connect);
	$('recheck').addEventListener('click', function () { health(); });
	$('signout').addEventListener('click', function () {
		var done = function () { saveTokens(null); location.reload(); };
		if (conn) conn.close();
		if (auth) auth.revoke().then(done, done); else done();
	});

	// ── Reading sensors ──
	// Sensors are found by the end of their name, so no serial numbers are written in this public file.
	function val(id) {
		var s = states[id];
		return s && ['unknown', 'unavailable', ''].indexOf(s.state) < 0 ? s.state : null;
	}
	function num(id) { var v = val(id); return v === null || isNaN(v) ? null : Number(v); }
	function find(re) { return Object.keys(states).filter(function (id) { return re.test(id); }).sort()[0]; }
	function deg(now, target) {
		if (now === null) return null;
		return Math.round(now) + '°' + (target ? ' / ' + Math.round(target) + '°' : '');
	}
	function clock(d) { return d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }); }

	var printing = {
		running: ['Printing', 'info'], prepare: ['Getting ready', 'info'], init: ['Getting ready', 'info'], slicing: ['Slicing', 'info'],
		pause: ['Paused', 'warn'], finish: ['Finished', 'ok'], failed: ['Failed', 'bad'], idle: ['Ready', 'ok'], offline: ['Offline', 'idle']
	};

	function drawPrinter() {
		var statusId = find(/^sensor\..*p2s.*_print_status$/) || find(/^sensor\..*_print_status$/);
		if (!statusId) {
			out('p-state', '', 'idle');
			out('p-name', 'Bambu Lab P2S');
			out('p-sub', 'Home Assistant isn\'t sharing the printer with this account.');
			return;
		}
		var base = statusId.replace(/^sensor\./, '').replace(/print_status$/, '');
		var s = function (n) { return 'sensor.' + base + n; };
		var status = val(statusId) || 'offline';
		var label = printing[status] || [status, 'idle'];
		var busy = ['running', 'prepare', 'init', 'slicing', 'pause'].indexOf(status) >= 0;
		var job = (val(s('task_name')) || '').replace(/\.(gcode\.3mf|3mf|gcode|glb|stl)$/i, '');
		var showJob = job && (busy || status === 'finish' || status === 'failed');
		var progress = num(s('print_progress')), layer = num(s('current_layer')), layers = num(s('total_layer_count'));
		var hours = num(s('remaining_time')), end = val(s('end_time'));

		out('p-state', label[0], label[1]);
		out('p-name', showJob ? job : 'Bambu Lab P2S');

		var left = '';
		if (busy && hours > 0) {
			var mins = Math.round(hours * 60);
			left = (mins >= 60 ? Math.floor(mins / 60) + ' h ' : '') + mins % 60 + ' min left';
		}
		out('p-sub', busy ? [progress === null ? '' : Math.round(progress) + '%', left].filter(Boolean).join(' · ') || 'Starting'
			: status === 'finish' ? 'The print is done' : status === 'failed' ? 'The last print stopped early' : status === 'offline' ? 'The printer is switched off or not connected' : 'Nothing is printing');
		$('p-bar').hidden = !busy;
		$('p-bar').firstElementChild.style.width = Math.max(0, Math.min(100, progress || 0)) + '%';

		var endDate = busy && end ? new Date(end) : null;
		out('p-end', endDate && !isNaN(endDate) ? 'Done at ' + clock(endDate) : '');

		// Picture of the model being printed
		var image = states['image.' + base + 'cover_image'], thumb = $('p-thumb');
		var src = showJob && image && val('image.' + base + 'cover_image') && image.attributes.entity_picture ? HASS + image.attributes.entity_picture : '';
		if (thumb.dataset.src !== src) {
			thumb.dataset.src = src;
			var icon = function () { thumb.textContent = '🖨️'; };
			if (src) {
				var img = new Image();
				img.alt = 'Preview of ' + job; img.onerror = icon;
				img.src = src;
				thumb.replaceChildren(img);
			} else icon();
		}

		$('p-error').hidden = val('binary_sensor.' + base + 'hms_errors') !== 'on';
		var humidity = find(new RegExp('^sensor\\..*ams_1_humidity$'));
		var temps = [['Nozzle', 'nozzle'], ['Bed', 'bed'], ['Chamber', 'chamber']].map(function (t) {
			var now = deg(num(s(t[1] + '_temperature')));
			return now && t[0] + ' ' + now;
		}).filter(Boolean).join(' · ');
		out('p-temps', temps);
		$('p-mini').hidden = !temps;
		BH.stats($('p-stats'), [
			['Progress', busy && progress !== null ? Math.round(progress) + '%' : null],
			['Time left', left.replace(' left', '')],
			['Layer', busy && layer !== null ? layer + (layers ? ' / ' + layers : '') : null],
			['Nozzle', deg(num(s('nozzle_temperature')), num(s('nozzle_target_temperature')))],
			['Bed', deg(num(s('bed_temperature')), num(s('bed_target_temperature')))],
			['Chamber', deg(num(s('chamber_temperature')))],
			['AMS humidity', humidity && num(humidity) !== null ? Math.round(num(humidity)) + '%' : null]
		]);

		var trays = Object.keys(states).filter(function (id) { return /^sensor\..*ams_\d+_tray_\d+$/.test(id); }).sort();
		$('p-ams').hidden = !trays.length;
		$('p-dots').replaceChildren.apply($('p-dots'), trays.filter(function (id) { return /^#[0-9a-f]{6}/i.test(states[id].attributes.color || '') && !states[id].attributes.empty; }).map(function (id) {
			var a = states[id].attributes, dot = document.createElement('i');
			dot.style.background = a.color.slice(0, 7);
			dot.title = a.type || states[id].state;
			if (a.active) dot.className = 'on';
			return dot;
		}));
		$('p-trays').replaceChildren.apply($('p-trays'), trays.map(function (id) {
			var a = states[id].attributes, empty = a.empty === true || val(id) === null || /^empty$/i.test(states[id].state);
			var el = document.createElement('div'), swatch = document.createElement('i'), name = document.createElement('b'), rest = document.createElement('span');
			el.className = 'tray' + (a.active ? ' on' : '');
			if (!empty && /^#[0-9a-f]{6}/i.test(a.color || '')) swatch.style.background = a.color.slice(0, 7);
			name.textContent = empty ? 'Empty' : a.type || states[id].state;
			rest.textContent = empty ? '' : a.active ? 'In use' : a.remain >= 0 && a.remain_enabled !== false ? a.remain + '% left' : '';
			el.append(swatch, name, rest);
			return el;
		}));
	}

	function level(v) {
		return v >= cfg.radiation.high ? ['High', 'bad'] : v >= cfg.radiation.elevated ? ['Above normal', 'warn'] : ['Normal', 'ok'];
	}

	function drawRadiation() {
		// The counter calls its dose sensor "msv_h" but reports µSv/h, like the alert in Home Assistant expects.
		dose = find(/^sensor\..*geiger.*_([mu]sv_?h|usvh)$/);
		var cpmId = find(/^sensor\..*geiger.*_cpm$/), v = dose ? num(dose) : null, cpm = cpmId ? num(cpmId) : null;
		$('r-big').hidden = v === null;
		if (v === null) {
			out('r-state', dose ? 'No reading' : '', dose ? 'warn' : 'idle');
			out('r-value', '–');
			out('r-sub', dose ? 'The Geiger counter isn\'t answering. Check its power and Wi-Fi.' : 'Home Assistant isn\'t sharing the Geiger counter with this account.');
		} else {
			var l = level(v);
			out('r-state', l[0], l[1]);
			out('r-value', v.toFixed(2));
			out('r-sub', l[1] === 'bad' ? 'About ' + Math.round(v / 0.1) + ' times normal. Check the counter, and follow Home Front Command.'
				: l[1] === 'warn' ? 'It could be a glitch in the counter. Keep an eye on it.' : cpm === null ? 'Last 24 hours' : cpm + ' clicks a minute');
		}
		var values = history ? history.map(function (p) { return p[1]; }) : [];
		BH.stats($('r-stats'), [
			['Clicks a minute', cpm],
			['24-hour average', values.length ? (values.reduce(function (a, b) { return a + b; }, 0) / values.length).toFixed(2) : null],
			['24-hour high', history ? history.peak.toFixed(2) : null]
		]);
		if (dose && historyFor !== dose) loadHistory();
	}

	// ── 24-hour graph ──
	function loadHistory() {
		if (!conn || !dose) return;
		historyFor = dose;
		var id = dose, end = Date.now(), start = end - 86400000;
		conn.sendMessagePromise({ type: 'history/history_during_period', start_time: new Date(start).toISOString(), entity_ids: [id], minimal_response: true, no_attributes: true }).then(function (r) {
			var step = 15 * 60000, buckets = {}, peak = 0;
			(r[id] || []).forEach(function (p) {
				var v = parseFloat(p.s);
				if (isNaN(v)) return;
				peak = Math.max(peak, v);
				var b = Math.max(0, Math.floor((p.lu * 1000 - start) / step));
				(buckets[b] = buckets[b] || []).push(v);
			});
			var points = Object.keys(buckets).map(function (b) {
				return [Number(b), buckets[b].reduce(function (a, c) { return a + c; }, 0) / buckets[b].length];
			}).sort(function (a, b) { return a[0] - b[0]; });
			history = points.length > 1 ? points : null;
			if (history) history.peak = peak;
			['r-spark', 'r-chart'].forEach(function (el) { graph($(el), history); });
			drawRadiation();
		}, function () { /* no history for this account: the live number still shows */ });
	}
	setInterval(loadHistory, 10 * 60000);

	function graph(el, points) {
		if (!points) { el.replaceChildren(); return; }
		var top = Math.max(0.2, Math.max.apply(null, points.map(function (p) { return p[1]; })) * 1.15);
		var y = function (v) { return (100 - v / top * 100).toFixed(2); };
		var line = points.map(function (p) { return (p[0] / 95 * 100).toFixed(2) + ',' + y(p[1]); }).join(' ');
		var limit = cfg.radiation.elevated;
		el.innerHTML = '<svg class="spark" viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="Radiation over the last 24 hours">' +
			(limit < top ? '<line class="lim" x1="0" x2="100" y1="' + y(limit) + '" y2="' + y(limit) + '"/>' : '') +
			'<polyline class="l" points="' + line + '"/></svg><div class="ends"><span>24 hours ago</span><span>Now</span></div>';
	}

	// ── House summary and red alert ──
	function drawHome() {
		var ids = Object.keys(states);
		var people = ids.filter(function (id) { return id.indexOf('person.') === 0; });
		var home = people.filter(function (id) { return states[id].state === 'home'; }).map(function (id) { return (states[id].attributes.friendly_name || '').split(' ')[0]; });
		// Light groups are left out so that a lamp isn't counted twice.
		var lights = ids.filter(function (id) { return id.indexOf('light.') === 0 && states[id].state === 'on' && !states[id].attributes.entity_id; }).length;
		var alarm = val(find(/^alarm_control_panel\./) || '');
		var alarmText = alarm && ({ disarmed: 'Off', triggered: 'Triggered', arming: 'Turning on', pending: 'Turning on' }[alarm] || 'On');
		var facts = [
			['At home', people.length ? home.join(', ') || 'Nobody' : null],
			['Lights on', String(lights)],
			['Alarm', alarmText]
		];
		BH.stats($('h-stats'), facts);
		$('h-stats').hidden = false;
		$('h-about').hidden = true;
		$('h-facts').replaceChildren.apply($('h-facts'), facts.filter(function (f) { return f[1]; }).map(function (f) {
			var el = document.createElement('span'), b = document.createElement('b');
			b.textContent = f[1];
			el.append(f[0] + ' ', b);
			return el;
		}));

		var oref = val('sensor.oref_alert'), box = $('oref'), text = '';
		if (oref === 'alert') text = 'Red alert at home. Go to the shelter. · צבע אדום, להיכנס למרחב מוגן';
		else if (oref === 'pre_alert') text = 'Early warning at home. Stay close to a shelter. · התרעה מוקדמת, להישאר קרוב למרחב מוגן';
		if (box.textContent !== text) box.textContent = text;
		box.className = 'strip alarm' + (oref === 'pre_alert' ? ' early' : '');
		box.hidden = !text;
	}

	function draw() { drawPrinter(); drawRadiation(); drawHome(); }

	// ── Start ──
	if (fromLogin || BH.store.get(TOKENS)) { strip('Connecting to home…'); connect(); }
	else { signedOut(); health(); }
})();

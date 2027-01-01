// The encrypted 3D model of the house. The password decrypts models/house.enc in the browser.
// The file format is the one encrypt-model.html writes: 16-byte salt, 12-byte IV, AES-256-GCM data.
// The house itself is a bundle that assets/house/viewer.html shows. Any other GLB or OBJ model gets the simple viewer below.
(function () {
	'use strict';
	var BH = window.BH, $ = BH.$, LIB = 'assets/vendor/three/';
	var renderer, scene, camera, controls, size, running = false;

	function status(text, share) {
		$('house-status').textContent = text;
		if (share !== undefined) $('house-bar').style.width = Math.round(share * 100) + '%';
	}
	// Lets the browser draw the status text before heavy work starts.
	function breathe() { return new Promise(function (r) { setTimeout(r, 30); }); }

	var file = null;
	async function download() {
		if (file) return file;
		var response = await fetch('models/house.enc', { cache: 'no-cache' });
		if (!response.ok) throw new Error('The model file isn\'t on the site (error ' + response.status + ').');
		var total = Number(response.headers.get('content-length')) || 6e6, got = 0, parts = [];
		for (var reader = response.body.getReader(); ;) {
			var step = await reader.read();
			if (step.done) break;
			parts.push(step.value);
			got += step.value.length;
			status('Downloading ' + (got / 1e6).toFixed(0) + ' of ' + (total / 1e6).toFixed(0) + ' MB', Math.min(1, got / total) * .7);
		}
		return (file = new Uint8Array(await new Blob(parts).arrayBuffer()));
	}

	async function decrypt(data, password) {
		var base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
		var key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: data.subarray(0, 16), iterations: 100000, hash: 'SHA-256' },
			base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
		return crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.subarray(16, 28) }, key, data.subarray(28));
	}

	// Either one GLB file, or a bundle ("BNDL") of an OBJ with its materials and pictures.
	function unpack(buffer) {
		var bytes = new Uint8Array(buffer);
		if (new TextDecoder().decode(bytes.subarray(0, 4)) !== 'BNDL') return null;
		var view = new DataView(buffer), at = 8, files = [];
		for (var i = view.getUint32(4, true); i > 0; i--) {
			var n = view.getUint16(at, true);
			var name = new TextDecoder().decode(bytes.subarray(at + 2, at + 2 + n));
			at += 2 + n;
			var len = view.getUint32(at, true);
			files.push({ name: name, data: bytes.subarray(at + 4, at + 4 + len) });
			at += 4 + len;
		}
		return files;
	}

	// The house: its decrypted files go to the viewer page, which fills the screen.
	var frame = null;
	async function openHouse(files) {
		frame = document.createElement('iframe');
		frame.className = 'house-frame';
		frame.title = '3D model of the house';
		frame.src = 'assets/house/viewer.html';
		$('house').append(frame);
		$('house').classList.add('live');
		try {
			await new Promise(function (ok) { frame.onload = ok; });
			if (!frame.contentWindow.openHouse) throw new Error('3D graphics are turned off in this browser.');
			frame.focus();
			await frame.contentWindow.openHouse(files, function () { $('house').close(); });
		} catch (error) {
			frame.remove();
			frame = null;
			$('house').classList.remove('live');
			throw error;
		}
	}

	async function readModel(buffer, files) {
		var THREE = window.THREE;
		if (!files) {
			var draco = new THREE.DRACOLoader();
			draco.setDecoderPath(LIB);
			draco.setDecoderConfig({ type: 'js' });
			var loader = new THREE.GLTFLoader();
			loader.setDRACOLoader(draco);
			var gltf = await new Promise(function (ok, no) { loader.parse(buffer, '', ok, no); });
			draco.dispose();
			return gltf.scene;
		}
		var text = function (ext) {
			var f = files.find(function (x) { return x.name.toLowerCase().endsWith(ext); });
			return f && new TextDecoder().decode(f.data);
		};
		var obj = text('.obj'), mtl = text('.mtl'), loaderObj = new THREE.OBJLoader();
		if (!obj) throw new Error('The model file has no 3D shape in it.');
		if (mtl) {
			files.forEach(function (f) {
				if (/\.(obj|mtl)$/i.test(f.name)) return;
				var type = /\.png$/i.test(f.name) ? 'image/png' : /\.bmp$/i.test(f.name) ? 'image/bmp' : 'image/jpeg';
				mtl = mtl.split(f.name).join(URL.createObjectURL(new Blob([f.data], { type: type })));
			});
			var materials = new THREE.MTLLoader().parse(mtl, '');
			materials.preload();
			loaderObj.setMaterials(materials);
		}
		return loaderObj.parse(obj);
	}

	function build(model) {
		var THREE = window.THREE, box = new THREE.Box3().setFromObject(model), dim = box.getSize(new THREE.Vector3());
		model.scale.multiplyScalar(12 / (Math.max(dim.x, dim.y, dim.z) || 1));
		box.setFromObject(model);
		var mid = box.getCenter(new THREE.Vector3());
		model.position.x -= mid.x; model.position.z -= mid.z; model.position.y -= box.min.y;
		size = box.getSize(new THREE.Vector3());
		model.traverse(function (o) { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });

		scene = new THREE.Scene();
		scene.background = new THREE.Color(0x0d0d14);
		scene.add(model, new THREE.HemisphereLight(0xfff3e2, 0x4a4a6a, .5));
		var sun = new THREE.DirectionalLight(0xfff4e6, .6);
		sun.position.set(10, 16, 8);
		sun.castShadow = true;
		sun.shadow.mapSize.set(1024, 1024);
		sun.shadow.bias = -.0005; sun.shadow.normalBias = .03;
		['left', 'bottom'].forEach(function (k) { sun.shadow.camera[k] = -14; });
		['right', 'top'].forEach(function (k) { sun.shadow.camera[k] = 14; });
		scene.add(sun);
		var ground = new THREE.Mesh(new THREE.CircleGeometry(16, 64), new THREE.MeshStandardMaterial({ color: 0x0a0a16, roughness: 1 }));
		ground.rotation.x = -Math.PI / 2; ground.position.y = -.03; ground.receiveShadow = true;
		scene.add(ground);

		renderer = new THREE.WebGLRenderer({ antialias: true });
		renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
		renderer.outputEncoding = THREE.sRGBEncoding;
		renderer.shadowMap.enabled = true;
		renderer.shadowMap.type = THREE.PCFSoftShadowMap;
		$('viewer').replaceChildren(renderer.domElement);
		camera = new THREE.PerspectiveCamera(45, 1, .1, 200);
		controls = new THREE.OrbitControls(camera, renderer.domElement);
		controls.enableDamping = true;
		controls.maxPolarAngle = Math.PI / 2 - .02;
		controls.minDistance = 1; controls.maxDistance = 50;
		new ResizeObserver(fit).observe($('viewer'));
		fit();
		look('corner');
	}

	function fit() {
		var w = $('viewer').clientWidth, h = $('viewer').clientHeight;
		if (!w || !h) return;
		camera.aspect = w / h;
		camera.updateProjectionMatrix();
		renderer.setSize(w, h);
	}

	function look(view) {
		// Step back far enough that the whole model fits, also on a narrow phone.
		var reach = Math.hypot(size.x, size.y, size.z) / 2, half = Math.tan(camera.fov * Math.PI / 360);
		var far = reach / Math.sin(Math.atan(half * Math.min(1, camera.aspect)));
		controls.target.set(0, size.y / 2, 0);
		var dir = view === 'top' ? [0, 1, .001] : [.62, .5, .62], len = Math.hypot(dir[0], dir[1], dir[2]);
		camera.position.set(dir[0] / len * far, size.y / 2 + dir[1] / len * far, dir[2] / len * far);
		controls.update();
	}

	// Draws only while the panel is open, to save battery.
	function run() {
		if (running || !renderer) return;
		running = true;
		(function frame() {
			if (!$('house').open) { running = false; return; }
			requestAnimationFrame(frame);
			controls.update();
			renderer.render(scene, camera);
		})();
	}

	$('house-gate').addEventListener('submit', async function (e) {
		e.preventDefault();
		var password = $('house-pw').value, opened = false;
		if (!password) { $('house-err').textContent = 'Type the password first.'; return; }
		$('house-err').textContent = '';
		$('house-open').disabled = true;
		$('house-loading').hidden = false;
		try {
			var data = await download();
			status('Opening the model', .75);
			await breathe();
			var plain = await decrypt(data, password).catch(function () { throw new Error('That password isn\'t right.'); });
			opened = true;
			status('Building the house', .85);
			var files = unpack(plain);
			if (files && files.some(function (f) { return f.name === 'house.json.gz'; })) {
				await openHouse(files);
				file = null;
				return;
			}
			await BH.loadScript(LIB + 'three.min.js');
			for (var f of ['OrbitControls', 'DRACOLoader', 'GLTFLoader', 'OBJLoader', 'MTLLoader']) await BH.loadScript(LIB + f + '.js');
			await breathe();
			var model = await readModel(plain, files);
			$('house-gate-card').hidden = true;
			$('house-view').hidden = false;
			build(model);
			file = null;
			run();
		} catch (error) {
			console.error(error);
			$('house-gate-card').hidden = false;
			$('house-view').hidden = true;
			$('house-err').textContent = error instanceof TypeError ? 'The download didn\'t finish. Check your connection and try again.'
				: opened ? 'The password is right, but this device couldn\'t show the model. ' + error.message : error.message;
			if (!opened) $('house-pw').select();
		} finally {
			$('house-loading').hidden = true;
			$('house-open').disabled = false;
		}
	});

	document.querySelectorAll('[data-view]').forEach(function (b) { b.addEventListener('click', function () { look(b.dataset.view); }); });
	if ($('viewer').requestFullscreen) $('house-full').addEventListener('click', function () { $('viewer').requestFullscreen(); });
	else $('house-full').hidden = true;

	// Start drawing again when the panel is reopened, in the theme the page has by then.
	new MutationObserver(function () {
		run();
		if (frame && $('house').open) { frame.contentDocument.documentElement.dataset.theme = document.documentElement.dataset.theme; frame.focus(); }
	}).observe($('house'), { attributes: true, attributeFilter: ['open'] });
})();

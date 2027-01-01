// The walkable 3D model of the house. Everything about the house itself comes out of models/house.enc.
import * as THREE from '../vendor/three-170/three.module.min.js';
import { OrbitControls } from '../vendor/three-170/OrbitControls.js';
import { Reflector } from '../vendor/three-170/Reflector.js';

const $ = (id) => document.getElementById(id),
	calm = matchMedia('(prefers-reduced-motion:reduce)').matches,
	touch = matchMedia('(pointer:coarse)').matches;
// The model is in metres, Y up, origin at the middle of the house on the ground floor. Plan data is in centimetres, x east, y north.
const V = (x, y, z) => new THREE.Vector3((x - 330) / 100, z / 100, -(y - 640) / 100),
	planX = (p) => p.x * 100 + 330,
	planY = (p) => 640 - p.z * 100;
const lerp = (a, b, t) => a + (b - a) * t,
	clamp = (v, a, b) => Math.min(b, Math.max(a, v)),
	ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

// ---------- files
const unzip = (data) => new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
async function picture(name, data) {
	const u = URL.createObjectURL(new Blob([data], { type: name.endsWith('png') ? 'image/png' : 'image/jpeg' })),
		t = await new THREE.TextureLoader().loadAsync(u);
	URL.revokeObjectURL(u);
	t.flipY = false;
	if (!/_n\./.test(name)) t.colorSpace = THREE.SRGBColorSpace;
	if (name.startsWith('light')) {
		t.channel = 1;
		t.anisotropy = 4;
	} else {
		t.wrapS = t.wrapT = THREE.RepeatWrapping;
		t.anisotropy = renderer.capabilities.getMaxAnisotropy();
	}
	return t;
}

// ---------- renderer, sky, sun
const renderer = new THREE.WebGLRenderer({ antialias: true, stencil: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.localClippingEnabled = true;
$('stage').append(renderer.domElement);
renderer.domElement.tabIndex = 0;
const scene = new THREE.Scene(),
	camera = new THREE.PerspectiveCamera(36, 1, 0.05, 400);
const skyU = { top: { value: new THREE.Color() }, hor: { value: new THREE.Color() }, low: { value: new THREE.Color() } };
const dome = new THREE.Mesh(
	new THREE.SphereGeometry(180, 32, 20),
	new THREE.ShaderMaterial({
		side: THREE.BackSide,
		depthWrite: false,
		toneMapped: false,
		uniforms: skyU,
		vertexShader: 'varying vec3 d;void main(){d=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
		fragmentShader:
			'varying vec3 d;uniform vec3 top,hor,low;void main(){float y=normalize(d).y;vec3 c=y>0.?mix(hor,top,pow(y,.62)):mix(hor,low,smoothstep(0.,.34,-y));gl_FragColor=vec4(c,1.);\n#include <colorspace_fragment>\n}',
	}),
);
dome.renderOrder = -10;
scene.add(dome);
{
	// reflections: the same plain sky the baked light was computed with
	const s = new THREE.Scene();
	s.add(
		new THREE.Mesh(
			new THREE.SphereGeometry(10, 32, 16),
			new THREE.ShaderMaterial({
				side: THREE.BackSide,
				vertexShader: 'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
				fragmentShader:
					'varying vec3 d;void main(){float y=normalize(d).y;vec3 h=vec3(1.1,1.08,1.05),t=vec3(.62,.78,1.05),g=vec3(.36,.34,.31);gl_FragColor=vec4(y>0.?mix(h,t,pow(y,.5)):mix(g*1.25,g,-y),1.);}',
			}),
		),
	);
	const p = new THREE.PMREMGenerator(renderer);
	scene.environment = p.fromScene(s, 0.02).texture;
}
const sun = new THREE.DirectionalLight(0xffffff, 3);
sun.castShadow = true;
scene.add(sun, sun.target);
{
	const c = sun.shadow.camera,
		big = Math.min(renderer.capabilities.maxTextureSize, touch ? 3072 : 4096);
	sun.shadow.mapSize.set(big, big);
	c.near = 1;
	c.far = 90;
	sun.shadow.bias = -0.0004;
	sun.shadow.normalBias = 0.018;
}

// ---------- materials: baked sky light from two maps, mixed per floor
const LAYERS = { site: 'Plot', gf: 'Ground floor', ff: 'First floor', roof: 'Roof' };
const mixU = { site: { value: 0 }, gf: { value: 0 }, ff: { value: 0 }, roof: { value: 0 } },
	skyI = { value: new THREE.Color(1, 1, 1) },
	amb = { value: 0 },
	texB = { value: null };
const planes = [new THREE.Plane(new THREE.Vector3(-1, 0, 0), 99)],
	allMats = [],
	caps = [];
const MAPS = `
#if defined( RE_IndirectDiffuse ) && ( defined( USE_LIGHTMAP ) || defined( LIT_POINTS ) )
 #ifdef LIT_POINTS
  vec3 lmx = vLit * 1.3;
 #else
  vec3 lmx = mix( texture2D( lightMap, vLightMapUv ).rgb, texture2D( lightMapB, vLightMapUv ).rgb, uMix ) * 1.3;
 #endif
 irradiance += ( lmx + uAmb ) * uSky * PI;
#endif
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
 float occ = 1.;
 #if defined( USE_LIGHTMAP ) || defined( LIT_POINTS )
  occ = clamp( dot( lmx, vec3( .25, .6, .15 ) ) * 1.1 + uAmb, 0., 1. );
 #endif
 radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness ) * occ * uSky;
#endif`;
// furniture has its light stored per point instead
const POINTS = `#include <common>
#ifdef LIT_POINTS
 attribute vec4 la, lb; uniform float uMix; varying vec3 vLit;
 vec3 lin( vec3 c ) { return mix( c / 12.92, pow( ( c + .055 ) / 1.055, vec3( 2.4 ) ), step( .04045, c ) ); }
#endif`;
const glass = [];
const CUT = '#bf5637',
	EARTH = '#8d7461',
	FITTED = '#dba48c';
// The cut face. For each kind of solid, count along every line of sight whether the cutting plane lies inside one (far sides add one, near sides take one away), then colour those spots on the plane.
const STRUCTURE = /^(wall|paint|speck|cut|tile|ftile|wet|stone|attic|atticwood|soffit|concrete|grass|paving|path|base|walk|asphalt|terrace|soil)$/;
const count = (side, op) =>
	new THREE.MeshBasicMaterial({
		side,
		clippingPlanes: planes,
		colorWrite: false,
		depthWrite: false,
		depthTest: false,
		stencilWrite: true,
		stencilFunc: THREE.AlwaysStencilFunc,
		stencilFail: op,
		stencilZFail: op,
		stencilZPass: op,
	});
const counters = [count(THREE.BackSide, THREE.IncrementWrapStencilOp), count(THREE.FrontSide, THREE.DecrementWrapStencilOp)];
const faces = [EARTH, CUT, FITTED].map((color, k) => {
	const f = new THREE.Mesh(
		new THREE.PlaneGeometry(90, 90),
		new THREE.MeshBasicMaterial({
			color,
			toneMapped: false,
			stencilWrite: true,
			stencilRef: 0,
			stencilFunc: THREE.NotEqualStencilFunc,
			stencilFail: THREE.ReplaceStencilOp,
			stencilZFail: THREE.ReplaceStencilOp,
			stencilZPass: THREE.ReplaceStencilOp,
		}),
	);
	f.renderOrder = 11 + k * 10;
	f.visible = false;
	f.onAfterRender = (q) => q.clearStencil();
	scene.add(f);
	caps.push(f);
	return f;
});
function dress(name, layer, d, pics) {
	// d: colour, roughness, metalness, picture, relief picture with its strength
	if (name === 'cut') {
		const c = new THREE.MeshBasicMaterial({ color: CUT, toneMapped: false, clippingPlanes: planes, clipShadows: true });
		allMats.push(c);
		return c;
	}
	const inside = name.startsWith('in_'),
		clear = name === 'glass' || name === 'mesh' || name === 'in_glass',
		m = new THREE.MeshStandardMaterial({
			color: d.c,
			roughness: d.r,
			metalness: d.m ?? 0,
			map: d.t ? pics[d.t] : null,
			vertexColors: name === 'rooftile' || (inside && !d.t),
			transparent: clear,
			depthWrite: !clear,
			clippingPlanes: planes,
			clipShadows: true,
		});
	if (d.n) {
		m.normalMap = pics[d.n[0]];
		m.normalScale.set(d.n[1], -d.n[1]);
	}
	if (name === 'glass') {
		glass.push(m);
		m.opacity = 0.26;
	} else if (inside) {
		m.defines.LIT_POINTS = '';
		if (clear) m.opacity = 0.18;
	} else m.lightMap = pics['lightA.jpg'];
	if (name === 'mesh' || name === 'rooftile' || inside) m.side = THREE.DoubleSide;
	m.shadowSide = name === 'rooftile' || inside ? THREE.DoubleSide : THREE.FrontSide;
	m.onBeforeCompile = (s) => {
		s.uniforms.lightMapB = texB;
		s.uniforms.uMix = mixU[layer];
		s.uniforms.uSky = skyI;
		s.uniforms.uAmb = amb;
		s.vertexShader = s.vertexShader
			.replace('#include <common>', POINTS)
			.replace('#include <begin_vertex>', '#include <begin_vertex>\n#ifdef LIT_POINTS\n vLit = mix( lin( la.rgb ), lin( lb.rgb ), uMix );\n#endif');
		s.fragmentShader = s.fragmentShader
			.replace(
				'#include <common>',
				'#include <common>\nuniform sampler2D lightMapB;uniform float uMix,uAmb;uniform vec3 uSky;\n#ifdef LIT_POINTS\nvarying vec3 vLit;\n#endif',
			)
			.replace('#include <lights_fragment_maps>', MAPS);
	};
	m.customProgramCacheKey = () => 'house';
	allMats.push(m);
	return m;
}

// ---------- state
const tmp = new THREE.Vector3();
const layer = {},
	doors = [],
	solid = [];
let NAV,
	view = 'outside',
	dirty = true,
	walking = null;
const controls = new OrbitControls(camera, renderer.domElement);
Object.assign(controls, {
	enableDamping: !calm,
	dampingFactor: 0.08,
	minDistance: 3,
	maxDistance: 75,
	maxPolarAngle: 1.52,
	zoomToCursor: true,
	rotateSpeed: 0.7,
});
controls.addEventListener('change', () => {
	dirty = true;
});
controls.addEventListener('start', () => {
	tween = null;
});

// ---------- sun position (house axis taken as true north, 32° N)
const DATES = { jun: { n: 172, tz: 3 }, sep: { n: 264, tz: 3 }, dec: { n: 355, tz: 2 } };
let date = 'sep',
	hour = 15.6;
function sunAt(n, h, tz) {
	const r = Math.PI / 180,
		lat = 32 * r,
		lon = 34.85,
		B = (((n - 81) * 360) / 365) * r,
		dec = 23.45 * r * Math.sin((((284 + n) * 360) / 365) * r);
	const eot = 9.87 * Math.sin(2 * B) - 7.53 * Math.cos(B) - 1.5 * Math.sin(B),
		H = (h + (lon - 15 * tz) / 15 + eot / 60 - 12) * 15 * r;
	const up = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(H),
		east = -Math.cos(dec) * Math.sin(H),
		north = Math.cos(lat) * Math.sin(dec) - Math.sin(lat) * Math.cos(dec) * Math.cos(H);
	return new THREE.Vector3(east, up, -north);
}
const dark = () =>
	document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme:dark)').matches;
function light() {
	const d = sunAt(DATES[date].n, hour, DATES[date].tz),
		e = Math.max(d.y, 0.015),
		s = THREE.MathUtils.smoothstep(d.y, 0.0, 0.42),
		night = dark();
	sun.position
		.copy(d)
		.setY(e)
		.normalize()
		.multiplyScalar(45)
		.add(sun.target.position.set(-0.5, 0, -2));
	sun.color.setRGB(1, lerp(0.62, 0.955, s), lerp(0.32, 0.87, s));
	sun.intensity = lerp(0.4, 4.1, Math.sqrt(s)) * (d.y > 0 ? 1 : 0);
	skyI.value.setRGB(lerp(0.62, 0.74, s), lerp(0.55, 0.74, s), lerp(0.54, 0.74, s)).multiplyScalar(lerp(0.7, 1, s));
	const c = (t, a, b) => t.value.set(a).lerp(new THREE.Color(b), s);
	if (night) {
		c(skyU.top, '#1d2533', '#0d1620');
		c(skyU.hor, '#4a3b3c', '#2b3a47');
		c(skyU.low, '#1b1b20', '#161c23');
	} else {
		c(skyU.top, '#7f93b5', '#7fb0da');
		c(skyU.hor, '#f3c9a0', '#e6eef2');
		c(skyU.low, '#e0d2c3', '#e9e5dc');
	}
	const c_ = sun.shadow.camera,
		w = 21;
	c_.left = -w;
	c_.right = w;
	c_.top = 17;
	c_.bottom = -17;
	c_.updateProjectionMatrix();
	shadows();
	const h = Math.floor(hour),
		m = Math.floor((hour - h) * 60 + 1e-6);
	$('clock').textContent = `${h}:${String(m).padStart(2, '0')}`;
}
function shadows() {
	renderer.shadowMap.needsUpdate = true;
	dirty = true;
}

// ---------- camera moves
let tween = null;
const sph = (pos, at) => new THREE.Spherical().setFromVector3(pos.clone().sub(at));
function fly(pos, at, ms = 1100, done) {
	if (calm) ms = 0;
	const a = sph(camera.position, controls.target),
		b = sph(pos, at);
	let d = b.theta - a.theta;
	d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI;
	const t0 = performance.now(),
		from = controls.target.clone();
	tween = (now) => {
		const k = ms ? clamp((now - t0) / ms, 0, 1) : 1,
			e = ease(k);
		controls.target.lerpVectors(from, at, e);
		const s = new THREE.Spherical(lerp(a.radius, b.radius, e), lerp(a.phi, b.phi, e), a.theta + d * e);
		camera.position.setFromSpherical(s).add(controls.target);
		camera.lookAt(controls.target);
		if (k === 1) {
			tween = null;
			done?.();
		}
		dirty = true;
	};
}
// distance that fits a box of w x h metres around the target
function fit(at, az, el, w, h) {
	const t = Math.tan((camera.fov * Math.PI) / 360),
		free = 0.8,
		dist = Math.max(h / 2 / t / free, w / 2 / (t * camera.aspect) / 0.94),
		r = Math.PI / 180;
	return new THREE.Vector3(Math.sin(az * r) * Math.cos(el * r), Math.sin(el * r), -Math.cos(az * r) * Math.cos(el * r)).multiplyScalar(dist).add(at);
}
function home(v) {
	const tall = camera.aspect < 0.9;
	if (v === 'outside') {
		const at = tall ? V(250, 470, 190) : V(235, 500, 130);
		return [fit(at, tall ? 220 : 228, tall ? 24 : 23, tall ? 15 : 23, tall ? 15 : 14), at];
	}
	if (v === 'upstairs') {
		const at = V(320, 630, 380);
		return [tall ? fit(at, 192, 57, 10.1, 15.6) : fit(at, 246, 54, 17, 11.5), at];
	}
	if (v === 'downstairs') {
		const at = V(310, 640, 60);
		return [tall ? fit(at, 192, 58, 10, 16.5) : fit(at, 246, 55, 18, 12), at];
	}
	const at = cutDir === 'long' ? V(330, 620, 330) : V(330, 600, 330);
	return [cutDir === 'long' ? fit(at, 78, 12, tall ? 15.2 : 18, 11.5) : fit(at, 190, 12, tall ? 9 : 15, 11.5), at];
}

// ---------- showing and hiding floors
const vis = { roof: 1, ff: 1 };
function floors(roofOn, ffOn, ms = 520) {
	const from = { ...vis },
		t0 = performance.now();
	layer.roof.visible = layer.ff.visible = true;
	if (calm) ms = 0;
	anim.floors = (now) => {
		const k = ms ? clamp((now - t0) / ms, 0, 1) : 1,
			e = ease(k);
		vis.roof = lerp(from.roof, roofOn, e);
		vis.ff = lerp(from.ff, ffOn, e);
		layer.roof.position.y = (1 - vis.roof) * 3.2 + (1 - vis.ff) * 2.4;
		layer.ff.position.y = (1 - vis.ff) * 2.4;
		fade('roof', vis.roof);
		fade('ff', vis.ff);
		shadows();
		if (k === 1) delete anim.floors;
	};
}
function fade(l, v) {
	layer[l].visible = v > 0.01;
	for (const m of allMats)
		if (m.userData.l === l) {
			const b = m.userData.o,
				t = v < 0.999 || b < 1;
			if (m.transparent !== t) {
				m.transparent = t;
				m.needsUpdate = true;
			}
			m.opacity = b * v;
		}
}
const anim = {};

// ---------- doors
function swing(d, open, ms = 650) {
	if (d.open === open) return;
	d.open = open;
	const t0 = performance.now(),
		a = d.node.rotation.y,
		b = open ? d.swing : 0;
	if (calm) ms = 0;
	anim['door' + d.node.id] = (now) => {
		const k = ms ? clamp((now - t0) / ms, 0, 1) : 1;
		d.node.rotation.y = lerp(a, b, ease(k));
		shadows();
		return k === 1;
	};
}

// ---------- the cut
let cutDir = 'long',
	cutPos = 0.876;
function cutPlane() {
	const p = planes[0],
		on = view === 'cutaway';
	if (!on) {
		p.normal.set(-1, 0, 0);
		p.constant = 99;
	} else if (cutDir === 'long') {
		p.normal.set(-1, 0, 0);
		p.constant = (lerp(-60, 655, cutPos) + 0.137 - 330) / 100;
	} else {
		p.normal.set(0, 0, -1);
		p.constant = -(lerp(-10, 1270, 1 - cutPos) + 0.137 - 640) / 100;
	}
	for (const c of caps) c.visible = on;
	for (const f of faces) {
		p.coplanarPoint(f.position);
		f.lookAt(tmp.copy(f.position).sub(p.normal));
	}
	shadows();
}

// ---------- views
const VIEWS = [
	['outside', 'Outside'],
	['upstairs', 'Upstairs'],
	['downstairs', 'Downstairs'],
	['cutaway', 'Cutaway'],
	['walk', 'Walk in'],
];
$('views').innerHTML = VIEWS.map(([k, n]) => `<button id="v-${k}" aria-pressed="false">${n}</button>`).join('');
function setView(v, quick, room) {
	const was = view;
	view = v;
	measure.clear();
	for (const [k] of VIEWS) $('v-' + k).setAttribute('aria-pressed', k === v);
	$('o-cut').hidden = v !== 'cutaway';
	$('rooms').hidden = v !== 'walk';
	$('stick').hidden = v !== 'walk' || !touch;
	$('hint').classList.toggle('top', v === 'walk');
	hint(measure.on ? 'Tap two points to measure between them.' : null);
	const ms = quick ? 0 : 520;
	for (const d of doors) swing(d, v === 'walk' || !/^(Front|Garden)/.test(d.node.name), quick ? 0 : 650);
	const go = () => {
		floors(v === 'upstairs' || v === 'downstairs' ? 0 : 1, v === 'downstairs' ? 0 : 1, v === 'walk' || was === 'walk' ? 0 : ms);
		cutPlane();
		anim.mix = (() => {
			const a = { ...Object.fromEntries(Object.entries(mixU).map(([k, u]) => [k, u.value])) },
				b = { site: 0, roof: 0, gf: +(v === 'downstairs' || v === 'cutaway'), ff: +(v === 'upstairs' || v === 'cutaway') },
				t0 = performance.now(),
				A = amb.value,
				B = v === 'cutaway' ? 0.14 : v === 'walk' ? 0.03 : 0.0;
			return (now) => {
				const k = ms ? clamp((now - t0) / ms, 0, 1) : 1;
				for (const l in a) mixU[l].value = lerp(a[l], b[l], k);
				amb.value = lerp(A, B, k);
				dirty = true;
				return k === 1;
			};
		})();
	};
	if (v === 'walk') {
		veil(() => {
			go();
			startWalk(room);
		});
		return;
	}
	if (was === 'walk') {
		veil(() => {
			stopWalk();
			go();
			const [p, t] = home(v);
			controls.target.copy(t);
			camera.position.copy(p);
			camera.lookAt(t);
			tags();
		});
		return;
	}
	go();
	const [p, t] = home(v);
	fly(p, t, quick ? 0 : 1100);
	tags();
}
function veil(f) {
	if (calm) {
		f();
		dirty = true;
		return;
	}
	$('veil').style.opacity = 1;
	setTimeout(() => {
		f();
		dirty = true;
		requestAnimationFrame(() =>
			requestAnimationFrame(() => {
				$('veil').style.opacity = 0;
			}),
		);
	}, 230);
}

// ---------- room names
let tagList = [];
function tags() {
	$('tags')
		.querySelectorAll('button')
		.forEach((b) => b.remove());
	tagList = [];
	const lev = view === 'upstairs' ? [306] : view === 'downstairs' ? [0, 34] : null;
	if (!lev || !NAV) return;
	for (const r of NAV.rooms)
		if (lev.includes(r.z)) {
			const b = document.createElement('button');
			b.id = 'room-' + r.n.toLowerCase().replace(/\W+/g, '-');
			b.append(r.n);
			const s = document.createElement('small');
			s.textContent = r.a.toFixed(1) + ' m²';
			b.append(s);
			b.title = 'Walk into the ' + r.n.toLowerCase();
			b.onclick = () => setView('walk', false, r);
			$('tags').append(b);
			tagList.push({ el: b, p: V(r.l[0], r.l[1], r.z + 40), w: b.offsetWidth + 4, h: b.offsetHeight + 3 });
		}
	dirty = true;
}
function spot(p) {
	tmp.copy(p).project(camera);
	return { x: (tmp.x * 0.5 + 0.5) * innerWidth, y: (-0.5 * tmp.y + 0.5) * innerHeight, off: tmp.z > 1 };
}
function put(el, s) {
	el.style.opacity = s.off || anim.floors ? 0 : 1;
	el.style.transform = `translate(${s.x.toFixed(1)}px,${s.y.toFixed(1)}px) translate(-50%,-50%)`;
}
function putTags() {
	const s = tagList.map((t) => spot(t.p));
	for (let n = 0; n < 3; n++)
		for (let i = 0; i < s.length; i++)
			for (let j = 0; j < i; j++) {
				// overlapping labels push each other apart
				const a = s[i],
					b = s[j],
					ox = (tagList[i].w + tagList[j].w) / 2 - Math.abs(a.x - b.x),
					oy = (tagList[i].h + tagList[j].h) / 2 - Math.abs(a.y - b.y);
				if (ox <= 0 || oy <= 0) continue;
				const k = ox < oy ? 'x' : 'y',
					d = (Math.min(ox, oy) / 2) * (a[k] < b[k] ? -1 : 1);
				a[k] += d;
				b[k] -= d;
			}
	s.forEach((q, i) => put(tagList[i].el, q));
}

// ---------- picking, measuring
const ray = new THREE.Raycaster();
function pick(x, y, all) {
	ray.setFromCamera(new THREE.Vector2((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2), camera);
	for (const h of ray.intersectObjects(all ?? solid, false)) {
		let o = h.object,
			seen = true;
		for (; o; o = o.parent) if (!o.visible) seen = false;
		if (!seen) continue;
		if (view === 'cutaway' && planes[0].distanceToPoint(h.point) < 0) continue;
		return h;
	}
	return null;
}
const measure = {
	on: false,
	pts: [],
	g: new THREE.Group(),
	out: null,
	clear() {
		this.pts = [];
		this.g.clear();
		this.out?.remove();
		this.out = null;
		dirty = true;
	},
	dot(p) {
		const s = new THREE.Mesh(
			new THREE.SphereGeometry(1, 16, 12),
			new THREE.MeshBasicMaterial({ color: '#b94f31', depthTest: false, toneMapped: false }),
		);
		s.position.copy(p);
		s.renderOrder = 20;
		s.userData.dot = true;
		this.g.add(s);
	},
	tap(x, y) {
		const h = pick(x, y);
		if (!h) return;
		if (this.pts.length === 2) this.clear();
		this.pts.push(h.point.clone());
		this.dot(h.point);
		if (this.pts.length === 1) {
			hint('Now tap the second point.');
			dirty = true;
			return;
		}
		const [a, b] = this.pts,
			l = new THREE.Line(
				new THREE.BufferGeometry().setFromPoints([a, b]),
				new THREE.LineBasicMaterial({ color: '#b94f31', depthTest: false, toneMapped: false }),
			);
		l.renderOrder = 19;
		this.g.add(l);
		const flat = Math.hypot(a.x - b.x, a.z - b.z),
			up = Math.abs(a.y - b.y),
			d = a.distanceTo(b);
		this.out = document.createElement('output');
		this.out.textContent = d.toFixed(2) + ' m';
		$('tags').append(this.out);
		hint(
			flat > 0.05 && up > 0.05
				? `${d.toFixed(2)} m in a straight line: ${flat.toFixed(2)} m across, ${up.toFixed(2)} m up. Tap to measure again.`
				: `${d.toFixed(2)} m. Tap to measure again.`,
		);
		dirty = true;
	},
};
scene.add(measure.g);
function hint(t) {
	$('hint').hidden = !t;
	$('hint').textContent = t ?? '';
}

// ---------- walking: circle against wall outlines, feet on the highest surface within a step
const R = 0.24,
	EYE = 1.62,
	keys = new Set(),
	joy = { x: 0, y: 0 };
const inPoly = (p, x, y) => {
	let c = false;
	for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2)
		if (p[i + 1] > y !== p[j + 1] > y && x < ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) c = !c;
	return c;
};
const inside = (rings, x, y) => rings.reduce((c, r) => c !== inPoly(r, x, y), false);
function ground(x, y, foot) {
	const c = [];
	for (const [z, p] of NAV.steps) if (inPoly(p, x, y)) c.push(z);
	if (inside(NAV.ff, x, y)) c.push(306);
	if (inside(NAV.gf, x, y)) c.push(0);
	else {
		const g = NAV.grid,
			i = Math.round((x - g.x) / g.d),
			j = Math.round((y - g.y) / g.d);
		if (i < 0 || j < 0 || i >= g.w || j >= g.h) return null;
		const k = g.s.charCodeAt(j * g.w + i);
		if (k !== 33) c.push((k === 126 ? 92 : k) - 105);
	}
	let best = null;
	for (const z of c) if (z <= foot + 46 && (best === null || z > best)) best = z;
	return best;
}
function collide(x, y, foot) {
	const a = Math.ceil((foot + 47 - NAV.z0) / NAV.dz),
		b = Math.floor((foot + 168 - NAV.z0) / NAV.dz),
		r = R * 100;
	for (let it = 0; it < 4; it++) {
		let hit = false;
		for (let k = Math.max(0, a); k <= Math.min(b, NAV.slices.length - 1); k++)
			for (const s of NAV.slices[k])
				for (let i = 0, n = s.length; i < n; i += 2) {
					const x0 = s[i],
						y0 = s[i + 1],
						x1 = s[(i + 2) % n],
						y1 = s[(i + 3) % n],
						dx = x1 - x0,
						dy = y1 - y0,
						t = clamp(((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy || 1), 0, 1),
						ex = x - x0 - t * dx,
						ey = y - y0 - t * dy,
						d = Math.hypot(ex, ey);
					if (d < r && d > 1e-4) {
						x += (ex / d) * (r - d);
						y += (ey / d) * (r - d);
						hit = true;
					}
				}
		if (!hit) break;
	}
	return [x, y];
}
// eyes adapt: the dimmer the spot, the more the picture opens up
function adapt(x, y, up) {
	const g = NAV.adapt,
		u = clamp(x / g.d, 0, g.w - 1.001),
		v = clamp(y / g.d, 0, g.h - 1.001),
		i = Math.floor(u),
		j = Math.floor(v),
		q = (m, n) => (g.s[up].charCodeAt(n * g.w + m) - 40) / 16;
	return lerp(lerp(q(i, j), q(i + 1, j), u - i), lerp(q(i, j + 1), q(i + 1, j + 1), u - i), v - j);
}
function startWalk(room) {
	for (const m of glass) m.opacity = m.userData.o = 0.09;
	controls.enabled = false;
	camera.fov = camera.aspect < 0.9 ? 78 : 64;
	camera.near = 0.04;
	camera.updateProjectionMatrix();
	const r = room ?? NAV.tour[0];
	walking = { x: r.s[0], y: r.s[1], foot: r.z, eye: r.z, yaw: 0, pitch: -0.04 + (r.p ?? 0), goal: null, stuck: 0 };
	aim(r.t);
	expo.snap = true;
	if (!measure.on)
		hint(
			touch
				? 'Drag to look. Use the stick or tap the floor to move.'
				: 'Drag to look. Walk with W A S D or click the floor. Click doors to open them.',
		);
	clearTimeout(startWalk.t);
	startWalk.t = setTimeout(() => {
		if (walking && !measure.on) hint(null);
	}, 6000);
	const box = $('rooms');
	if (!box.childElementCount) {
		for (const q of NAV.tour) {
			const b = document.createElement('button');
			b.id = 'go-' + q.n.toLowerCase().replace(/\W+/g, '-');
			b.textContent = q.n;
			b.onclick = () =>
				veil(() => {
					Object.assign(walking, { x: q.s[0], y: q.s[1], foot: q.z, eye: q.z, pitch: -0.04 + (q.p ?? 0), goal: null });
					aim(q.t);
					expo.snap = true;
				});
			box.append(b);
		}
	}
	tags();
}
function aim(t) {
	walking.yaw = Math.atan2(t[0] - walking.x, t[1] - walking.y);
}
function stopWalk() {
	walking = null;
	expo.snap = true;
	for (const m of glass) m.opacity = m.userData.o = 0.26;
	keys.clear();
	controls.enabled = true;
	camera.fov = 36;
	camera.near = 0.05;
	camera.up.set(0, 1, 0);
	camera.updateProjectionMatrix();
}
function step(dt) {
	const w = walking,
		K = (k) => keys.has(k);
	let f = (K('w') || K('arrowup')) - (K('s') || K('arrowdown')) - joy.y,
		s = K('d') - K('a') + joy.x;
	w.yaw += ((K('arrowright') || K('e')) - (K('arrowleft') || K('q'))) * 1.9 * dt;
	let v = Math.hypot(f, s),
		px = w.x,
		py = w.y;
	const sp = (K('shift') ? 300 : 175) * dt;
	if (v > 0.02) {
		w.goal = null;
		if (v > 1) {
			f /= v;
			s /= v;
		}
		const c = Math.cos(w.yaw),
			n = Math.sin(w.yaw);
		px += (n * f + c * s) * sp;
		py += (c * f - n * s) * sp;
	} else if (w.goal) {
		const dx = w.goal[0] - w.x,
			dy = w.goal[1] - w.y,
			d = Math.hypot(dx, dy);
		if (d < 8) w.goal = null;
		else {
			const q = Math.min(1, (240 * dt) / d);
			px += dx * q;
			py += dy * q;
		}
	}
	if (px !== w.x || py !== w.y) {
		let [x, y] = collide(px, py, w.foot),
			g = ground(x, y, w.foot);
		if (g === null) {
			x = w.x;
			y = w.y;
			g = w.foot;
		}
		if (w.goal && Math.hypot(x - w.x, y - w.y) < 60 * dt && ++w.stuck > 12) w.goal = null;
		else if (!w.goal || Math.hypot(x - w.x, y - w.y) >= 60 * dt) w.stuck = 0;
		w.x = x;
		w.y = y;
		w.foot = g;
		dirty = true;
	}
	if (Math.abs(w.eye - w.foot) > 0.2) {
		w.eye = lerp(w.eye, w.foot, 1 - Math.exp(-11 * dt));
		dirty = true;
	}
	camera.position.copy(V(w.x, w.y, w.eye + EYE * 100));
	const cp = Math.cos(w.pitch);
	camera.lookAt(tmp.set(Math.sin(w.yaw) * cp, Math.sin(w.pitch), -Math.cos(w.yaw) * cp).add(camera.position));
	const inn = inside(NAV.gf, w.x, w.y) || (w.eye > 200 && inside(NAV.ff, w.x, w.y));
	expo.to = inn ? adapt(w.x, w.y, +(w.eye > 200)) : 1;
	return v > 0.02 || !!w.goal || keys.size > 0;
}
const expo = { v: 1, to: 1 };

// ---------- mirrors: true reflections while walking, drawn only from spots where the mirror can be seen
const mirrors = [],
	mirrorSize = () => {
		const k = renderer.getPixelRatio() * 0.75;
		return [Math.min(1400, innerWidth * k), Math.min(1400, innerHeight * k)].map(Math.round);
	};
function hang() {
	for (const [x, y, z, a, b, c, w, h] of NAV.mirrors) {
		const [tw, th] = mirrorSize(),
			m = new Reflector(new THREE.PlaneGeometry(w / 100, h / 100), { textureWidth: tw, textureHeight: th, color: 0xbababa }),
			draw = m.onBeforeRender;
		m.position.copy(V(x, y, z));
		m.lookAt(V(x + a * 100, y + b * 100, z + c * 100));
		m.visible = false;
		m.onBeforeRender = (q, s, cam) => {
			const k = q.toneMappingExposure;
			for (const u in skyU) skyU[u].value.multiplyScalar(1 / k);
			draw(q, s, cam);
			for (const u in skyU) skyU[u].value.multiplyScalar(k);
		}; // the sky isn't exposed like the rooms
		layer.ff.add(m);
		mirrors.push(m);
	}
}
function look() {
	let on = 0;
	if (walking && walking.eye > 200) {
		const g = NAV.adapt,
			u = walking.x / g.d,
			v = walking.y / g.d;
		for (const i of [Math.floor(u), Math.ceil(u)])
			for (const j of [Math.floor(v), Math.ceil(v)]) if (i >= 0 && j >= 0 && i < g.w && j < g.h) on |= NAV.see.charCodeAt(j * g.w + i) - 48;
	}
	mirrors.forEach((m, i) => {
		m.visible = !!((on >> i) & 1);
	});
}

// ---------- pointer and keys
const el = renderer.domElement;
let down = null;
el.addEventListener('pointerdown', (e) => {
	if (e.button) return;
	if (!down) down = { id: e.pointerId, x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, t: performance.now(), moved: false };
	else down.moved = true;
});
addEventListener('pointermove', (e) => {
	if (!down || e.pointerId !== down.id) return;
	if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 7) down.moved = true;
	if (walking) {
		const k = (((camera.fov / innerHeight) * Math.PI) / 180) * 1.25;
		walking.yaw -= (e.clientX - down.lx) * k;
		walking.pitch = clamp(walking.pitch + (e.clientY - down.ly) * k, -1.35, 1.35);
		dirty = true;
	}
	down.lx = e.clientX;
	down.ly = e.clientY;
});
addEventListener('pointerup', (e) => {
	if (!down || e.pointerId !== down.id) return;
	const d = down;
	down = null;
	if (d.moved || performance.now() - d.t > 450) return;
	tap(e.clientX, e.clientY);
});
addEventListener('pointercancel', (e) => {
	if (down?.id === e.pointerId) down = null;
});
function tap(x, y) {
	if (measure.on) {
		measure.tap(x, y);
		return;
	}
	const h = pick(x, y);
	if (!h) return;
	for (let o = h.object; o; o = o.parent) {
		const d = doors.find((q) => q.node === o);
		if (d) {
			swing(d, !d.open);
			return;
		}
	}
	if (walking && h.face && h.face.normal.y > 0.7 && h.point.y < camera.position.y - 0.4) {
		walking.goal = [planX(h.point), planY(h.point)];
		walking.stuck = 0;
		dirty = true;
	}
}
addEventListener('keydown', (e) => {
	if (e.metaKey || e.ctrlKey || e.altKey || /INPUT/.test(document.activeElement?.tagName)) return;
	const k = e.key.toLowerCase();
	if (walking && /^(w|a|s|d|q|e|shift|arrow.*)$/.test(k)) {
		keys.add(k);
		dirty = true;
		if (k.startsWith('arrow')) e.preventDefault();
	} else if (/^[1-5]$/.test(k)) setView(VIEWS[k - 1][0]);
	else if (k === 'escape') {
		if (!$('about').hidden) about(false);
		else if (!$('o-sun').hidden) sheet(null);
		else $('t-close').click();
	}
});
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => keys.clear());
{
	const s = $('stick'),
		n = s.firstElementChild;
	let id = null;
	const mv = (e) => {
		const b = s.getBoundingClientRect(),
			r = b.width / 2 - 12;
		let x = (e.clientX - b.left - b.width / 2) / r,
			y = (e.clientY - b.top - b.height / 2) / r;
		const l = Math.hypot(x, y);
		if (l > 1) {
			x /= l;
			y /= l;
		}
		joy.x = x;
		joy.y = y;
		n.style.transform = `translate(${x * r * 0.72}px,${y * r * 0.72}px)`;
		dirty = true;
	};
	const end = (e) => {
		if (e.pointerId !== id) return;
		id = null;
		joy.x = joy.y = 0;
		n.style.transform = '';
	};
	s.addEventListener('pointerdown', (e) => {
		e.preventDefault();
		id = e.pointerId;
		s.setPointerCapture(id);
		mv(e);
	});
	s.addEventListener('pointermove', (e) => {
		if (e.pointerId === id) mv(e);
	});
	s.addEventListener('pointerup', end);
	s.addEventListener('pointercancel', end);
}

// ---------- buttons
function sheet(k) {
	const s = k === 'sun';
	$('o-sun').hidden = !s;
	$('t-sun').setAttribute('aria-pressed', s);
}
function about(on) {
	$('about').hidden = !on;
	$('t-about').setAttribute('aria-pressed', on);
	if (on) $('about-x').focus();
}
for (const [k] of VIEWS)
	$('v-' + k).onclick = () => {
		if (k !== view || k !== 'walk') setView(k);
	};
$('t-sun').onclick = () => sheet($('o-sun').hidden ? 'sun' : null);
$('t-measure').onclick = () => {
	measure.on = !measure.on;
	$('t-measure').setAttribute('aria-pressed', measure.on);
	measure.clear();
	hint(measure.on ? 'Tap two points to measure between them.' : null);
};
$('t-north').onclick = () => {
	if (walking) {
		walking.yaw = 0;
		dirty = true;
		return;
	}
	const q = sph(camera.position, controls.target);
	q.theta = 0;
	fly(new THREE.Vector3().setFromSpherical(q).add(controls.target), controls.target.clone(), 700);
};
$('t-about').onclick = () => about($('about').hidden);
$('about-x').onclick = () => {
	about(false);
	$('t-about').focus();
};
for (const k in DATES)
	$('m-' + k).onclick = () => {
		date = k;
		for (const q in DATES) $('m-' + q).setAttribute('aria-pressed', q === k);
		const r = k === 'dec' ? [6.9, 16.5] : k === 'jun' ? [5.9, 19.5] : [6.7, 18.5];
		$('hour').min = r[0];
		$('hour').max = r[1];
		hour = clamp(hour, r[0], r[1]);
		$('hour').value = hour;
		light();
	};
$('hour').oninput = (e) => {
	hour = +e.target.value;
	light();
};
$('cut').oninput = (e) => {
	cutPos = +e.target.value;
	cutPlane();
};
for (const [k, d] of [
	['long', 'long'],
	['cross', 'cross'],
])
	$('c-' + k).onclick = () => {
		cutDir = d;
		$('c-long').setAttribute('aria-pressed', d === 'long');
		$('c-cross').setAttribute('aria-pressed', d === 'cross');
		cutPos = d === 'long' ? 0.876 : 0.78;
		$('cut').value = cutPos;
		cutPlane();
		const [p, t] = home('cutaway');
		fly(p, t);
	};
new MutationObserver(light).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
matchMedia('(prefers-color-scheme:dark)').addEventListener('change', light);

// ---------- size and loop
function size() {
	const w = innerWidth,
		h = innerHeight,
		was = camera.aspect < 0.9;
	if (!w || !h) return; // the panel is closed
	renderer.setSize(w, h, false);
	for (const m of mirrors) m.getRenderTarget().setSize(...mirrorSize());
	camera.aspect = w / h;
	if (walking) camera.fov = camera.aspect < 0.9 ? 78 : 64;
	camera.updateProjectionMatrix();
	dirty = true;
	if (NAV && !walking && was !== camera.aspect < 0.9) {
		const [p, t] = home(view);
		controls.target.copy(t);
		camera.position.copy(p);
	}
}
new ResizeObserver(size).observe($('stage'));
size();
// drop the resolution a step if the phone can't keep up
let drawn = 0,
	slow = 0;
function pace(now) {
	const gap = now - drawn;
	drawn = now;
	if (gap > 200 || document.hidden) return;
	slow = clamp(slow + (gap > 42 ? 1 : -1), 0, 60);
	const pr = renderer.getPixelRatio();
	if (slow >= 30 && pr > 1) {
		slow = 0;
		renderer.setPixelRatio(Math.max(1, pr - 0.4));
		renderer.setSize(innerWidth, innerHeight, false);
	}
}
let last = 0;
function frame(now) {
	requestAnimationFrame(frame);
	const dt = Math.min(0.05, (now - last) / 1000);
	last = now;
	if (!NAV) return;
	tween?.(now);
	for (const k in anim) if (anim[k](now) === true) delete anim[k];
	let busy = false;
	if (walking) busy = step(dt);
	else {
		controls.update();
		expo.to = view === 'outside' ? 1 : 1.22;
	}
	if (expo.snap) {
		expo.v = expo.to;
		expo.snap = false;
		dirty = true;
	}
	if (Math.abs(expo.v - expo.to) > 0.004) {
		expo.v = lerp(expo.v, expo.to, 1 - Math.exp(-4 * dt));
		dirty = true;
	}
	if (!dirty && !busy) return;
	dirty = false;
	renderer.toneMappingExposure = 0.84 * expo.v;
	dome.position.copy(camera.position);
	measure.g.traverse((o) => {
		if (o.userData.dot) o.scale.setScalar(0.0065 * camera.position.distanceTo(o.position) * (camera.fov / 36));
	});
	$('needle').style.transform = `rotate(${((walking ? -walking.yaw : controls.getAzimuthalAngle()) * 180) / Math.PI}deg)`;
	pace(now);
	look();
	renderer.render(scene, camera);
	if (tagList.length) putTags();
	if (measure.out) put(measure.out, spot(tmp2.copy(measure.pts[0]).add(measure.pts[1]).multiplyScalar(0.5)));
}
const tmp2 = new THREE.Vector3();
requestAnimationFrame(frame);

// ---------- start
// numbers packed as text: one character for small ones, two or five for the rest
function unpack(s, signed) {
	const o = new Int32Array(s.length);
	let i = 0,
		n = 0;
	const c = () => {
		const k = s.charCodeAt(i++);
		return k - (k > 92 ? 36 : 35);
	};
	while (i < s.length) {
		let v = c();
		if (v > 60) {
			const t = c();
			v += 30 * (t < 90 ? t : 90 + c() + 91 * c() + 8281 * c());
		}
		o[n++] = signed ? (v & 1 ? -(v + 1) / 2 : v / 2) : v;
	}
	return o.subarray(0, n);
}
const undelta = (a, n, k) => {
	const s = new Array(n).fill(0),
		o = new Float32Array(a.length);
	for (let i = 0; i < a.length; i++) o[i] = (s[i % n] += a[i]) * k;
	return o;
}; // each number is the change from the vertex before
async function start(list) {
	const files = Object.fromEntries(list.map((f) => [f.name, f.data])),
		read = async (n) => JSON.parse(await unzip(files[n + '.json.gz']));
	await new Promise((r) => setTimeout(r, 30));
	const pics = Object.fromEntries(
		await Promise.all(
			Object.keys(files)
				.filter((n) => /(jpg|png)$/.test(n))
				.map(async (n) => [n, await picture(n, files[n])]),
		),
	);
	texB.value = pics['lightB.jpg'];
	$('about-text').innerHTML = await unzip(files['about.html.gz']);
	const nv = await read('nav'),
		[looks, ...pieces] = (await read('house')).concat(await read('inside')),
		made = new Map(),
		model = new THREE.Group();
	model.name = 'Home';
	scene.add(model);
	for (const l in LAYERS) {
		layer[l] = new THREE.Group();
		layer[l].name = LAYERS[l];
		model.add(layer[l]);
	}
	// house.json and inside.json: one record per piece. l layer, n name, m material, p positions in half millimetres, q normals, u picture and v light-map coordinates, c colours, i triangles, and for a door o hinge and s swing in degrees.
	// Furniture has k colours as on screen, and its light in a (house closed) and b (roof off), instead of v.
	const bytes = (a, n) => {
		const s = [0, 0, 0],
			o = new Uint8Array(n * 4);
		for (let i = 0; i < a.length; i++) o[((i / 3) | 0) * 4 + (i % 3)] = s[i % 3] += a[i];
		return new THREE.BufferAttribute(o, 4, true);
	};
	for (const r of pieces) {
		for (const k of 'pquvcabk') if (r[k]) r[k] = unpack(r[k], true);
		r.i = unpack(r.i);
		const g = new THREE.BufferGeometry(),
			set = (k, a, n, f) => g.setAttribute(k, new THREE.BufferAttribute(undelta(a, n, f), n));
		set('position', r.p, 3, 1 / 2000);
		set('normal', r.q, 3, 1 / 127);
		if (r.u) set('uv', r.u, 2, 1 / 4096);
		if (r.v) set('uv1', r.v, 2, 1 / 65535);
		if (r.c) set('color', r.c, 3, 1 / 255);
		if (r.a) {
			const n = r.p.length / 3;
			g.setAttribute('la', bytes(r.a, n));
			g.setAttribute('lb', bytes(r.b, n));
		}
		if (r.k) {
			const c = undelta(r.k, 3, 1 / 255);
			for (let i = 0; i < c.length; i++) c[i] = c[i] < 0.04045 ? c[i] / 12.92 : ((c[i] + 0.055) / 1.055) ** 2.4;
			g.setAttribute('color', new THREE.BufferAttribute(c, 3));
		}
		let top = 0;
		const ix = new (r.p.length > 196000 ? Uint32Array : Uint16Array)(r.i.length);
		for (let k = 0; k < ix.length; k++) {
			ix[k] = top - r.i[k];
			if (!r.i[k]) top++;
		}
		g.setIndex(new THREE.BufferAttribute(ix, 1));
		const key = r.l + r.m;
		if (!made.has(key)) {
			const m = dress(r.m, r.l, looks[r.m], pics);
			m.userData = { l: r.l, o: m.opacity };
			made.set(key, m);
		}
		let into = layer[r.l];
		if (r.o) {
			let d = doors.find((d) => d.node.name === r.n);
			if (!d) {
				const node = new THREE.Group(),
					swing = THREE.MathUtils.degToRad(r.s),
					open = !/^(Front|Garden)/.test(r.n);
				node.name = r.n;
				node.position.set(...r.o);
				node.rotation.y = open ? swing : 0;
				into.add(node);
				doors.push((d = { node, swing, open }));
			}
			into = d.node;
		}
		const o = new THREE.Mesh(g, made.get(key)),
			thin = r.m === 'glass' || r.m === 'mesh' || r.m === 'in_glass';
		o.castShadow = o.receiveShadow = !thin;
		if (thin) o.renderOrder = r.m === 'glass' ? 5 : 4;
		into.add(o);
		if (!thin) {
			solid.push(o);
			if (r.m !== 'rooftile' && !r.a)
				for (const q of counters) {
					const c = new THREE.Mesh(g, q);
					c.visible = false;
					c.renderOrder = 10 + (!STRUCTURE.test(r.m) ? 20 : r.l === 'site' ? 0 : 10);
					o.add(c);
					caps.push(c);
				}
		}
	}
	{
		// soft contact shadow under the plot
		const c = document.createElement('canvas');
		c.width = c.height = 256;
		const g = c.getContext('2d');
		g.shadowColor = 'rgba(0,0,0,1)';
		g.shadowBlur = 34;
		g.shadowOffsetX = 512;
		g.fillRect(74 - 512, 40, 108, 176);
		const p = new THREE.Mesh(
			new THREE.PlaneGeometry(26, 48),
			new THREE.MeshBasicMaterial({
				alphaMap: null,
				map: new THREE.CanvasTexture(c),
				transparent: true,
				opacity: 0.42,
				color: '#000',
				toneMapped: false,
				depthWrite: false,
			}),
		);
		p.rotation.x = -Math.PI / 2;
		p.position.set(-2, -1.37, -0.65);
		p.renderOrder = -5;
		scene.add(p);
	}
	NAV = nv;
	hang();
	light();
	$('areas').textContent = [
		['Downstairs', (z) => z < 200],
		['Upstairs', (z) => z > 200],
	]
		.map(
			([t, f]) =>
				`${t}: ` +
				NAV.rooms
					.filter((r) => f(r.z))
					.map((r) => `${r.n.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())} ${r.a.toFixed(1)}`)
					.join(', ') +
				' m².',
		)
		.join(' ');
	const [p, t] = home('outside');
	controls.target.copy(t);
	camera.position.copy(
		calm
			? p
			: p
					.clone()
					.sub(t)
					.applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.55)
					.multiplyScalar(1.18)
					.add(t),
	);
	setView('outside', true);
	if (!calm) {
		camera.position.copy(
			p
				.clone()
				.sub(t)
				.applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.55)
				.multiplyScalar(1.18)
				.add(t),
		);
		fly(p, t, 1900);
	}
	const see = allMats.filter((m) => !m.transparent && (m.userData.l === 'roof' || m.userData.l === 'ff'));
	for (const on of [true, false]) {
		for (const m of see) {
			m.transparent = on;
			m.needsUpdate = true;
		}
		renderer.compile(scene, camera);
	}
	dirty = true;
	await new Promise((r) => setTimeout(r, 60));
	$('load').style.opacity = 0;
	setTimeout(() => {
		renderer.setRenderTarget(mirrors[0].getRenderTarget());
		renderer.compile(scene, camera);
		renderer.setRenderTarget(null);
	}, 1200);
	setTimeout(() => $('load').remove(), 750);
}
// The 3D House panel calls this once, with the files out of models/house.enc and what the × button should do.
self.openHouse = (files, close) => {
	$('t-close').onclick = close;
	return start(files);
};

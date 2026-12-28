// The moving dots and lines behind the page, and the glow around the mouse.
(function() {
	if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
	var canvas = document.getElementById('particle-canvas');
	var ctx = canvas.getContext('2d');
	var mouse = { x: -1000, y: -1000 };
	var particles = [];
	var PARTICLE_COUNT = 80;
	var CONNECT_DIST = 140;
	var MOUSE_DIST = 200;
	var animId;

	function resize() {
		canvas.width = window.innerWidth;
		canvas.height = window.innerHeight;
	}
	window.addEventListener('resize', resize);
	resize();

	function Particle() {
		this.x = Math.random() * canvas.width;
		this.y = Math.random() * canvas.height;
		this.vx = (Math.random() - 0.5) * 0.4;
		this.vy = (Math.random() - 0.5) * 0.4;
		this.r = Math.random() * 1.5 + 0.5;
	}

	for (var i = 0; i < PARTICLE_COUNT; i++) {
		particles.push(new Particle());
	}

	document.addEventListener('mousemove', function(e) {
		mouse.x = e.clientX;
		mouse.y = e.clientY;
		// cursor glow
		var glow = document.getElementById('cursor-glow');
		glow.style.left = e.clientX + 'px';
		glow.style.top = e.clientY + 'px';
		if (!glow.classList.contains('active')) glow.classList.add('active');
	});
	document.addEventListener('mouseleave', function() {
		mouse.x = -1000;
		mouse.y = -1000;
		document.getElementById('cursor-glow').classList.remove('active');
	});

	function draw() {
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		var isLight = document.documentElement.dataset.theme === 'light';
		var baseColor = isLight ? '99,102,241' : '140,140,255';
		var mouseColor = '99,102,241';

		for (var i = 0; i < particles.length; i++) {
			var p = particles[i];
			p.x += p.vx;
			p.y += p.vy;

			if (p.x < 0 || p.x > canvas.width) p.vx *= -1;
			if (p.y < 0 || p.y > canvas.height) p.vy *= -1;

			// Mouse repulsion
			var dx = p.x - mouse.x;
			var dy = p.y - mouse.y;
			var distMouse = Math.sqrt(dx * dx + dy * dy);
			if (distMouse < MOUSE_DIST) {
				var force = (MOUSE_DIST - distMouse) / MOUSE_DIST * 0.02;
				p.vx += dx * force;
				p.vy += dy * force;
			}

			// Dampen velocity
			p.vx *= 0.998;
			p.vy *= 0.998;

			// Draw particle
			ctx.beginPath();
			ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
			ctx.fillStyle = 'rgba(' + baseColor + ', 0.3)';
			ctx.fill();

			// Connect lines - particles to particles
			for (var j = i + 1; j < particles.length; j++) {
				var p2 = particles[j];
				var ddx = p.x - p2.x;
				var ddy = p.y - p2.y;
				var dist = Math.sqrt(ddx * ddx + ddy * ddy);
				if (dist < CONNECT_DIST) {
					var alpha = (1 - dist / CONNECT_DIST) * 0.15;
					ctx.beginPath();
					ctx.moveTo(p.x, p.y);
					ctx.lineTo(p2.x, p2.y);
					ctx.strokeStyle = 'rgba(' + baseColor + ',' + alpha + ')';
					ctx.lineWidth = 0.6;
					ctx.stroke();
				}
			}

			// Connect to mouse with brighter lines
			if (distMouse < MOUSE_DIST) {
				var malpha = (1 - distMouse / MOUSE_DIST) * 0.4;
				ctx.beginPath();
				ctx.moveTo(p.x, p.y);
				ctx.lineTo(mouse.x, mouse.y);
				ctx.strokeStyle = 'rgba(' + mouseColor + ',' + malpha + ')';
				ctx.lineWidth = 0.8;
				ctx.stroke();
			}
		}

		animId = requestAnimationFrame(draw);
	}
	draw();
})();

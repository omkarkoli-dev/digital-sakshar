/* ==========================================================================
   Digital Sakshar — 3D Visuals, Tilt/Glare, Parallax, Confetti & Certificate Engine
   Zero external dependencies — pure Canvas 2D + CSS 3D Transforms
   ========================================================================== */

window.DS_3D = (function () {
  let heroAnimId = null;

  function isMotionReduced() {
    return (
      document.body.classList.contains('simple-mode') ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  /* ------------------------------------------------------------------------
     1. Interactive 3D Hero Canvas (Rotating 3D Icosahedron + Orbital Nodes)
        + Pointer-driven CSS 3D Diorama Tilt
     ------------------------------------------------------------------------ */
  function initHero3D() {
    if (heroAnimId) {
      cancelAnimationFrame(heroAnimId);
      heroAnimId = null;
    }

    const canvas = document.getElementById('hero3dCanvas');
    const stage = document.querySelector('.hero-3d-stage');
    const scene = document.querySelector('.diorama-scene');
    if (!canvas || !stage) return;

    if (isMotionReduced()) {
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (scene) scene.style.transform = 'none';
      return;
    }

    const ctx = canvas.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let w = stage.clientWidth || 360;
    let h = stage.clientHeight || 320;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Build 3D icosahedron vertices
    const phi = (1 + Math.sqrt(5)) / 2;
    const rawVerts = [
      [-1, phi, 0], [1, phi, 0], [-1, -phi, 0], [1, -phi, 0],
      [0, -1, phi], [0, 1, phi], [0, -1, -phi], [0, 1, -phi],
      [phi, 0, -1], [phi, 0, 1], [-phi, 0, -1], [-phi, 0, 1]
    ].map(([x, y, z]) => {
      const len = Math.hypot(x, y, z);
      return { x: x / len, y: y / len, z: z / len };
    });

    // Connect nearby vertices to form crisp 3D geodesic wireframe
    const edges = [];
    for (let i = 0; i < rawVerts.length; i++) {
      for (let j = i + 1; j < rawVerts.length; j++) {
        const d = Math.hypot(
          rawVerts[i].x - rawVerts[j].x,
          rawVerts[i].y - rawVerts[j].y,
          rawVerts[i].z - rawVerts[j].z
        );
        if (d < 1.15) edges.push([i, j]);
      }
    }

    // Floating orbital dust particles
    const particles = Array.from({ length: 22 }, (_, i) => ({
      angle: (i / 22) * Math.PI * 2,
      radius: 105 + (i % 4) * 18,
      yOff: ((i % 5) - 2) * 26,
      speed: 0.004 + (i % 3) * 0.002,
      size: 2.2 + (i % 3)
    }));

    let rotX = 0.35;
    let rotY = 0.2;
    let targetRotX = 0.35;
    let targetRotY = 0.2;

    const onMove = (e) => {
      const rect = stage.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
      targetRotY = nx * 0.7;
      targetRotX = -ny * 0.55;
      if (scene && !isMotionReduced()) {
        scene.style.transform = `rotateY(${nx * 14}deg) rotateX(${-ny * 12}deg)`;
      }
    };

    const onLeave = () => {
      targetRotX = 0.35;
      targetRotY = 0.2;
      if (scene) scene.style.transform = 'rotateY(0deg) rotateX(0deg)';
    };

    stage.onmousemove = onMove;
    stage.onmouseleave = onLeave;

    function project(v, rx, ry, scale) {
      // Rotate Y
      let x = v.x * Math.cos(ry) - v.z * Math.sin(ry);
      let z = v.x * Math.sin(ry) + v.z * Math.cos(ry);
      // Rotate X
      let y = v.y * Math.cos(rx) - z * Math.sin(rx);
      z = v.y * Math.sin(rx) + z * Math.cos(rx);
      const fov = 420;
      const dist = 3.2;
      const p = fov / (dist - z);
      return {
        sx: w / 2 + x * scale * (p / 140),
        sy: h / 2 + y * scale * (p / 140),
        z
      };
    }

    let t = 0;
    function frame() {
      if (!document.getElementById('hero3dCanvas') || isMotionReduced()) return;
      t += 0.008;
      rotX += (targetRotX - rotX) * 0.05;
      rotY += (targetRotY - rotY) * 0.05;

      ctx.clearRect(0, 0, w, h);

      // Soft warm glow behind wireframe
      const grad = ctx.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, 155);
      grad.addColorStop(0, 'rgba(154, 91, 52, 0.20)');
      grad.addColorStop(1, 'rgba(154, 91, 52, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, 155, 0, Math.PI * 2);
      ctx.fill();

      const scale = Math.min(w, h) * 0.36;
      const pts = rawVerts.map((v) => project(v, rotX + Math.sin(t * 0.7) * 0.15, rotY + t, scale));

      // Draw 3D wireframe edges
      ctx.lineWidth = 1.15;
      for (const [a, b] of edges) {
        const pa = pts[a];
        const pb = pts[b];
        const depth = (pa.z + pb.z + 2) / 4;
        ctx.strokeStyle = `rgba(154, 91, 52, ${(0.12 + depth * 0.34).toFixed(2)})`;
        ctx.beginPath();
        ctx.moveTo(pa.sx, pa.sy);
        ctx.lineTo(pb.sx, pb.sy);
        ctx.stroke();
      }

      // Draw glowing 3D vertices
      for (const p of pts) {
        const alpha = 0.25 + ((p.z + 1) / 2) * 0.65;
        ctx.fillStyle = `rgba(154, 91, 52, ${alpha.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, 2.8 + (p.z + 1), 0, Math.PI * 2);
        ctx.fill();
      }

      // Orbiting 3D particles
      for (const pt of particles) {
        pt.angle += pt.speed;
        const ox = Math.cos(pt.angle) * pt.radius;
        const oz = Math.sin(pt.angle) * pt.radius;
        const depthScale = 320 / (320 - oz);
        const px = w / 2 + ox * depthScale;
        const py = h / 2 + (pt.yOff + Math.sin(pt.angle * 2) * 10) * depthScale;
        ctx.fillStyle = `rgba(154, 91, 52, ${(0.14 + depthScale * 0.24).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(px, py, pt.size * depthScale * 0.75, 0, Math.PI * 2);
        ctx.fill();
      }

      heroAnimId = requestAnimationFrame(frame);
    }

    heroAnimId = requestAnimationFrame(frame);
  }

  /* ------------------------------------------------------------------------
     2. 3D Perspective Tilt + Specular Glare on Cards
     ------------------------------------------------------------------------ */
  function bindTiltCards(root = document) {
    const cards = root.querySelectorAll('.tilt-card');
    cards.forEach((card) => {
      if (card.dataset.tiltBound) return;
      card.dataset.tiltBound = '1';

      if (!card.querySelector('.card-glare')) {
        const glare = document.createElement('div');
        glare.className = 'card-glare';
        card.appendChild(glare);
      }

      card.addEventListener('mousemove', (e) => {
        if (isMotionReduced() || window.innerWidth < 780) return;
        const rect = card.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        const px = x / rect.width;
        const py = y / rect.height;
        const rotY = (px - 0.5) * 11;
        const rotX = (0.5 - py) * 11;

        card.style.transform = `perspective(900px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) translateY(-6px)`;
        const glare = card.querySelector('.card-glare');
        if (glare) {
          glare.style.background = `radial-gradient(circle at ${(px * 100).toFixed(1)}% ${(py * 100).toFixed(1)}%, rgba(255,255,255,0.52), transparent 62%)`;
        }
      });

      card.addEventListener('mouseleave', () => {
        card.style.transform = '';
      });
    });
  }

  /* ------------------------------------------------------------------------
     3. Scroll Reveal, Count-Up Stats & Subtle Ambient Parallax
     ------------------------------------------------------------------------ */
  function initScrollReveal(root = document) {
    const els = root.querySelectorAll('.reveal');
    if (isMotionReduced() || !('IntersectionObserver' in window)) {
      els.forEach((el) => el.classList.add('in-view'));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('in-view');
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: '0px 0px -40px 0px' }
    );
    els.forEach((el) => io.observe(el));
  }

  function initCountUps(root = document) {
    const nums = root.querySelectorAll('.count-up');
    nums.forEach((el) => {
      const target = Number(el.dataset.target || 0);
      const suffix = el.dataset.suffix || '';
      if (isMotionReduced()) {
        el.textContent = target + suffix;
        return;
      }
      const start = performance.now();
      const dur = 1100;
      function step(now) {
        const p = Math.min((now - start) / dur, 1);
        const eased = 1 - Math.pow(1 - p, 3);
        el.textContent = Math.round(eased * target) + suffix;
        if (p < 1) requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    });
  }

  function initParallax() {
    const orbs = document.querySelectorAll('.orb');
    window.addEventListener(
      'scroll',
      () => {
        if (isMotionReduced() || window.innerWidth < 780) return;
        const y = window.scrollY;
        orbs.forEach((orb, idx) => {
          const factor = (idx + 1) * 0.08;
          orb.style.transform = `translate3d(0, ${(y * factor).toFixed(1)}px, 0)`;
        });
      },
      { passive: true }
    );
  }

  /* ------------------------------------------------------------------------
     4. Confetti Burst (Topic / Quiz Completion)
     ------------------------------------------------------------------------ */
  function fireConfetti() {
    if (isMotionReduced()) return;
    const canvas = document.getElementById('confettiCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const colors = ['#9A5B34', '#D9B99B', '#2F6F4E', '#2A2926', '#E3A857'];
    const pieces = Array.from({ length: 80 }, () => ({
      x: canvas.width * (0.25 + Math.random() * 0.5),
      y: canvas.height * 0.35,
      vx: (Math.random() - 0.5) * 14,
      vy: -6 - Math.random() * 10,
      size: 6 + Math.random() * 6,
      rot: Math.random() * 360,
      vrot: (Math.random() - 0.5) * 12,
      color: colors[Math.floor(Math.random() * colors.length)]
    }));

    const start = performance.now();
    function loop(now) {
      const elapsed = now - start;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      pieces.forEach((p) => {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.34;
        p.rot += p.vrot;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate((p.rot * Math.PI) / 180);
        ctx.globalAlpha = Math.max(0, 1 - elapsed / 1700);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.65);
        ctx.restore();
      });
      if (elapsed < 1700) {
        requestAnimationFrame(loop);
      } else {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    }
    requestAnimationFrame(loop);
  }

  /* ------------------------------------------------------------------------
     5. Deterministic SVG QR Generator + High-Res Certificate PNG Download
     ------------------------------------------------------------------------ */
  function generateQrSvg(text, size = 96) {
    const cells = 15;
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }

    const grid = Array.from({ length: cells }, () => Array(cells).fill(false));

    function drawFinder(r0, c0) {
      for (let r = 0; r < 5; r++) {
        for (let c = 0; c < 5; c++) {
          const border = r === 0 || r === 4 || c === 0 || c === 4;
          const center = r === 2 && c === 2;
          grid[r0 + r][c0 + c] = border || center;
        }
      }
    }
    drawFinder(0, 0);
    drawFinder(0, cells - 5);
    drawFinder(cells - 5, 0);

    let seed = hash >>> 0;
    for (let r = 0; r < cells; r++) {
      for (let c = 0; c < cells; c++) {
        const inFinder =
          (r < 6 && c < 6) ||
          (r < 6 && c >= cells - 6) ||
          (r >= cells - 6 && c < 6);
        if (inFinder) continue;
        seed = (seed * 1664525 + 1013904223) >>> 0;
        grid[r][c] = (seed & 3) === 0 || (seed & 1) === 1;
      }
    }

    const cellSize = size / cells;
    let rects = '';
    for (let r = 0; r < cells; r++) {
      for (let c = 0; c < cells; c++) {
        if (grid[r][c]) {
          rects += `<rect x="${(c * cellSize).toFixed(1)}" y="${(r * cellSize).toFixed(1)}" width="${cellSize.toFixed(1)}" height="${cellSize.toFixed(1)}" rx="1" fill="#1F1E1C"/>`;
        }
      }
    }
    return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Certificate QR ${text}">
      <rect width="${size}" height="${size}" rx="8" fill="#FFFFFF"/>
      <g transform="translate(6,6) scale(${((size - 12) / size).toFixed(3)})">${rects}</g>
    </svg>`;
  }

  function downloadCertificatePng(cert) {
    const canvas = document.createElement('canvas');
    canvas.width = 1400;
    canvas.height = 920;
    const ctx = canvas.getContext('2d');

    // Warm paper background
    const bg = ctx.createLinearGradient(0, 0, 1400, 920);
    bg.addColorStop(0, '#FFFDF9');
    bg.addColorStop(1, '#EFE5D6');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1400, 920);

    // Outer & inner copper frames
    ctx.strokeStyle = '#9A5B34';
    ctx.lineWidth = 10;
    ctx.strokeRect(42, 42, 1316, 836);
    ctx.strokeStyle = '#D9B99B';
    ctx.lineWidth = 3;
    ctx.strokeRect(64, 64, 1272, 792);

    ctx.fillStyle = '#9A5B34';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText('DIGITAL SAKSHAR  •  CERTIFICATE OF COMPLETION', 110, 150);

    ctx.fillStyle = '#1F1E1C';
    ctx.font = 'italic 68px Georgia, serif';
    ctx.fillText(cert.learnerName || 'Digital Learner', 110, 310);

    ctx.fillStyle = '#5E574E';
    ctx.font = '28px sans-serif';
    ctx.fillText('has successfully completed the topic & assessment:', 110, 385);

    ctx.fillStyle = '#9A5B34';
    ctx.font = 'bold 48px Georgia, serif';
    ctx.fillText(cert.topicTitle, 110, 465);

    ctx.fillStyle = '#1F1E1C';
    ctx.font = '24px sans-serif';
    ctx.fillText(`Quiz Score: ${cert.score}%   |   Issued: ${cert.issuedDate}`, 110, 545);
    ctx.fillText(`Verification Code: ${cert.code}`, 110, 595);

    ctx.fillStyle = '#6E675E';
    ctx.font = '20px sans-serif';
    ctx.fillText(
      'Course-completion certificate issued by the Digital Sakshar learning website (not a government credential).',
      110,
      780
    );

    const link = document.createElement('a');
    link.download = `Digital-Sakshar-Certificate-${cert.code}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  }

  return {
    initHero3D,
    bindTiltCards,
    initScrollReveal,
    initCountUps,
    initParallax,
    fireConfetti,
    generateQrSvg,
    downloadCertificatePng
  };
})();

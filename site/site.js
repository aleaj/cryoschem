// CryoSchem landing page: diagram animation, scroll reveal, OS detection. No dependencies.
(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Sticky nav border once scrolled
  const nav = document.querySelector('.nav');
  const onScroll = () => nav.classList.toggle('scrolled', scrollY > 8);
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // Reveal sections on scroll
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
  }, { threshold: 0.12 });
  document.querySelectorAll('.reveal').forEach((el) => io.observe(el));

  // Highlight the visitor's system in the download section
  const ua = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || navigator.userAgent;
  const mobile = /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /mac/i.test(ua));
  if (mobile) document.documentElement.classList.add('is-mobile');
  const os = mobile ? null : /win/i.test(ua) ? 'windows' : /mac/i.test(ua) ? 'mac' : /linux|x11/i.test(ua) && !/android/i.test(navigator.userAgent) ? 'linux' : null;
  const names = { windows: 'Windows', mac: 'macOS', linux: 'Linux' };
  if (os) {
    document.querySelector(`.os-card[data-os="${os}"]`)?.classList.add('mine');
    const cta = document.getElementById('cta-download');
    if (cta) cta.textContent = `Download for ${names[os]}`;
  }

  // Hero diagram: inline the exported SVG so its parts can be animated
  const fig = document.getElementById('hero-diagram');
  fetch('assets/diagram.svg')
    .then((r) => (r.ok ? r.text() : Promise.reject(r.status)))
    .then((text) => {
      const svg = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
      if (svg.nodeName !== 'svg') return;
      svg.removeAttribute('width');
      svg.removeAttribute('height');
      svg.setAttribute('role', 'img');
      fig.replaceChildren(document.importNode(svg, true));
      if (!reduced) animate(fig.querySelector('svg'));
    })
    .catch(() => { /* keep the <img> fallback */ });

  function animate(svg) {
    const root = svg.querySelector('#diagram') || svg;
    const wires = [...svg.querySelectorAll('#wires path')];
    const pops = [...svg.querySelectorAll('[id^="comp-"], [id^="label-"]')];
    if (!wires.length) return;

    const yMax = Math.max(...[...wires, ...pops].map((el) => { const b = el.getBBox(); return b.y + b.height; }));
    const DESCEND = 2400; // ms for the drawing to reach the mixing chamber
    const at = (y) => 250 + (y / yMax) * DESCEND;

    fig.classList.add('anim');
    pops.forEach((el) => el.classList.add('pop'));
    const draws = wires.map((p) => {
      const len = p.getTotalLength();
      p.style.strokeDasharray = `${len}`;
      p.style.strokeDashoffset = `${len}`;
      return { p, len, y: p.getBBox().y };
    });

    const start = () => {
      fig.classList.add('go');
      for (const el of pops) setTimeout(() => el.classList.add('on'), at(el.getBBox().y));
      for (const { p, len, y } of draws) {
        p.animate([{ strokeDashoffset: len }, { strokeDashoffset: 0 }],
          { duration: 450 + len * 1.2, delay: at(y), easing: 'ease-out', fill: 'forwards' });
      }
      setTimeout(() => pulses(svg, root, yMax), DESCEND + 1200);
    };

    const seen = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) { seen.disconnect(); start(); }
    }, { threshold: 0.2 });
    seen.observe(fig);
  }

  // Signals: down the input and drive lines, up the output lines, at constant speed.
  function pulses(svg, root, yMax) {
    const NS = 'http://www.w3.org/2000/svg';
    const layer = document.createElementNS(NS, 'g');
    root.appendChild(layer);
    const V = 0.32;        // diagram units per ms
    const DASH = 22;
    const PERIOD = (yMax + 500) / V;
    const kinds = [
      ['[id^="wire-w-in"] path', 'down', '#3a8dde'],
      ['[id^="wire-w-drive"] path', 'down', '#6cc3a0'],
      ['[id^="wire-w-out"] path', 'up', '#e4572e'],
    ];
    const anims = [];
    for (const [sel, dir, colour] of kinds) {
      for (const src of svg.querySelectorAll(sel)) {
        const len = src.getTotalLength();
        if (len < 4) continue;
        const a = src.getPointAtLength(0), b = src.getPointAtLength(len);
        const s = dir === 'down' ? Math.min(a.y, b.y) : yMax - Math.max(a.y, b.y);
        const forward = dir === 'down' ? a.y <= b.y : a.y >= b.y;
        const p = document.createElementNS(NS, 'path');
        p.setAttribute('d', src.getAttribute('d'));
        p.setAttribute('class', 'pulse');
        p.setAttribute('stroke', colour);
        p.setAttribute('stroke-width', '3.4');
        p.style.strokeDasharray = `${DASH} ${len + DASH}`;
        layer.appendChild(p);
        const hidden0 = forward ? DASH : -len, hidden1 = forward ? -len : DASH;
        const o0 = Math.min(0.98, (s / V) / PERIOD);
        const o1 = Math.min(1, o0 + ((len + DASH) / V) / PERIOD);
        anims.push(p.animate([
          { strokeDashoffset: hidden0, offset: 0 },
          { strokeDashoffset: hidden0, offset: o0 },
          { strokeDashoffset: hidden1, offset: o1 },
          { strokeDashoffset: hidden1, offset: 1 },
        ], { duration: PERIOD, iterations: Infinity }));
      }
    }
    // Pause while the diagram is off screen
    new IntersectionObserver((es) => {
      const on = es[es.length - 1].isIntersecting;
      anims.forEach((x) => (on ? x.play() : x.pause()));
    }).observe(fig);
  }
})();

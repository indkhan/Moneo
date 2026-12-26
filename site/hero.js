const clamp = value => Math.min(1, Math.max(0, value));
const ease = x => x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2;

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function sizeCanvas(canvas) {
  const ratio = Math.min(devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(canvas.clientWidth * ratio));
  const h = Math.max(1, Math.round(canvas.clientHeight * ratio));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  return { w, h, ratio };
}

function whileVisible(element, draw) {
  let seen = false, frame = 0;
  const loop = now => { draw(now); frame = requestAnimationFrame(loop); };
  const update = () => { cancelAnimationFrame(frame); if (seen && !document.hidden) frame = requestAnimationFrame(loop); };
  new IntersectionObserver(([entry]) => { seen = entry.isIntersecting; update(); }).observe(element);
  document.addEventListener("visibilitychange", update);
}

export async function mountHero({ canvas, stage, look }) {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d unavailable");
  const tall = stage.clientWidth < 640;
  const images = new Map();
  const image = name => {
    if (!images.has(name)) images.set(name, loadImage(`assets/looks/${name}${tall ? "-tall" : ""}.webp`));
    return images.get(name);
  };
  let shown = look, current = await image(look), incoming = null, started = null, origin = { x: 0.5, y: 0.85 };
  const pointer = { x: 0, y: 0 }, tilt = { x: 0, y: 0 };
  addEventListener("pointermove", event => { pointer.x = event.clientX / innerWidth - 0.5; pointer.y = event.clientY / innerHeight - 0.5; }, { passive: true });
  const born = performance.now();

  const draw = now => {
    const { w, h, ratio } = sizeCanvas(canvas);
    ctx.clearRect(0, 0, w, h);
    const box = stage.getBoundingClientRect(), frame = canvas.getBoundingClientRect();
    const x = (box.left - frame.left) * ratio, y = (box.top - frame.top) * ratio;
    const bw = box.width * ratio, bh = box.height * ratio;
    if (bw < 2 || bh < 2) return;
    tilt.x += (pointer.y - tilt.x) * 0.08;
    tilt.y += (pointer.x - tilt.y) * 0.08;
    const arrive = 1 - (1 - clamp((now - born) / 1000)) ** 3;
    const dx = tilt.y * 16 * ratio, dy = tilt.x * 10 * ratio + (1 - arrive) * 28 * ratio;
    const radius = 16 * ratio;

    ctx.save();
    ctx.translate(x + dx, y + dy);
    ctx.shadowColor = "rgba(10, 16, 32, 0.24)";
    ctx.shadowBlur = 42 * ratio;
    ctx.shadowOffsetY = 18 * ratio;
    ctx.beginPath();
    ctx.roundRect(0, 0, bw, bh, radius);
    ctx.fillStyle = "#14161a";
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.clip();
    ctx.drawImage(current, 0, 0, bw, bh);

    if (incoming && started !== null) {
      const t = clamp((now - started) / 680);
      const r = ease(t) * Math.hypot(bw, bh);
      ctx.save();
      ctx.beginPath();
      ctx.arc(origin.x * bw, origin.y * bh, r, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(incoming, 0, 0, bw, bh);
      ctx.restore();
      if (t >= 1) { current = incoming; incoming = null; started = null; }
    }
    ctx.restore();
  };

  draw(performance.now());
  whileVisible(canvas, draw);

  return {
    async show(name, at) {
      const next = await image(name);
      if (name === shown) return;
      if (incoming) current = incoming;
      shown = name;
      incoming = next;
      const box = stage.getBoundingClientRect();
      if (at && box.width && box.height) origin = { x: clamp((at.x - box.left) / box.width), y: clamp((at.y - box.top) / box.height) };
      started = performance.now();
    },
    warm: names => names.reduce((before, name) => before.then(() => image(name)), Promise.resolve()),
  };
}

export async function mountCube(canvas) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const mark = await loadImage("assets/m.webp");
  let angle = -0.35, speed = 0, held = null;
  canvas.addEventListener("pointerdown", event => { held = event.clientX; canvas.setPointerCapture(event.pointerId); });
  canvas.addEventListener("pointermove", event => { if (held === null) return; speed = (event.clientX - held) * 0.01; held = event.clientX; });
  for (const end of ["pointerup", "pointercancel"]) canvas.addEventListener(end, () => { held = null; });

  whileVisible(canvas, now => {
    const { w, h, ratio } = sizeCanvas(canvas);
    ctx.clearRect(0, 0, w, h);
    speed += ((held === null ? 0.008 : 0) - speed) * 0.05;
    angle += speed;
    const size = Math.min(w, h) * 0.56, bob = Math.sin(now / 1100) * 6 * ratio;
    const cx = w / 2, cy = h / 2 + bob, squash = Math.max(0.25, Math.abs(Math.cos(angle)));
    ctx.save();
    ctx.translate(cx, cy);
    ctx.shadowColor = "rgba(26, 36, 0, 0.28)";
    ctx.shadowBlur = 32 * ratio;
    ctx.shadowOffsetY = 14 * ratio;
    ctx.scale(squash, 1);
    ctx.beginPath();
    ctx.roundRect(-size / 2, -size / 2, size, size, size * 0.22);
    ctx.fillStyle = "#0d0e10";
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.drawImage(mark, -size * 0.42, -size * 0.42, size * 0.84, size * 0.84);
    ctx.restore();
  });
}

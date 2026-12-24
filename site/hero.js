import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

const LENS = Math.tan(14 * Math.PI / 180);
const LIME = "#c8f542";
const clamp = value => Math.min(1, Math.max(0, value));
const ease = x => x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2;
const TURN_MS = 850;
const SPREAD_MS = 62;
const LIFT = 1.4;

function studio(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.VSMShadowMap;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(28, 1, 1, 200);
  const sun = new THREE.DirectionalLight(0xffffff, 1.75);
  sun.position.set(-9, 15, 26);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.radius = 14;
  sun.shadow.blurSamples = 20;
  sun.shadow.normalBias = 0.04;
  Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 15, bottom: -15, near: 1, far: 70 });
  scene.add(sun, new THREE.HemisphereLight(0xffffff, 0xdfe3ea, 1.74));
  return { renderer, scene, camera };
}

function resize({ renderer, camera }, canvas) {
  const { clientWidth: width, clientHeight: height } = canvas, ratio = Math.min(devicePixelRatio, 2);
  if (canvas.width === Math.round(width * ratio) && canvas.height === Math.round(height * ratio)) return;
  renderer.setPixelRatio(ratio);
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}

function whileVisible(element, draw) {
  let seen = false, frame = 0;
  const loop = now => { draw(now); frame = requestAnimationFrame(loop); };
  const update = () => { cancelAnimationFrame(frame); if (seen && !document.hidden) frame = requestAnimationFrame(loop); };
  new IntersectionObserver(([entry]) => { seen = entry.isIntersecting; update(); }).observe(element);
  document.addEventListener("visibilitychange", update);
}

function tiles({ width, height, columns, rows }) {
  const group = new THREE.Group(), count = columns * rows, tileWidth = width / columns, tileHeight = height / rows;
  const offsets = new Float32Array(count * 2);
  for (let index = 0; index < count; index++) offsets.set([(index % columns) / columns, Math.floor(index / columns) / rows], index * 2);
  const face = () => {
    const geometry = new THREE.PlaneGeometry(tileWidth * 1.001, tileHeight * 1.001);
    geometry.setAttribute("tile", new THREE.InstancedBufferAttribute(offsets, 2));
    const material = new THREE.MeshLambertMaterial({ map: new THREE.Texture() });
    material.onBeforeCompile = shader => {
      shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nattribute vec2 tile;")
        .replace("#include <uv_vertex>", `#include <uv_vertex>\nvMapUv = tile + uv * vec2(${(1 / columns).toFixed(6)}, ${(1 / rows).toFixed(6)});`);
      shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", `vec2 corner = abs(vMapUv - 0.5) * vec2(${width.toFixed(2)}, ${height.toFixed(2)}) - vec2(${(width / 2).toFixed(2)}, ${(height / 2).toFixed(2)}) + 0.3;
        if (length(max(corner, 0.0)) > 0.3) discard;\n#include <map_fragment>`);
    };
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const front = face(), reverse = face();
  const sides = new THREE.InstancedMesh(new THREE.BoxGeometry(tileWidth * 0.985, tileHeight * 0.985, 0.1), new THREE.MeshLambertMaterial({ color: "#30343b" }), count);
  sides.frustumCulled = false;
  sides.castShadow = true;
  const plate = new THREE.Mesh(new RoundedBoxGeometry(width, height, 0.16, 4, 0.07), new THREE.MeshLambertMaterial({ color: "#c3c8ce" }));
  plate.position.z = -0.16;
  plate.castShadow = true;
  group.add(sides, plate);

  const matrix = new THREE.Matrix4(), hidden = new THREE.Matrix4().makeScale(0, 0, 0), one = new THREE.Vector3(1, 1, 1), axis = new THREE.Vector3();
  const turn = new THREE.Quaternion(), half = new THREE.Quaternion(), side = new THREE.Quaternion(), place = new THREE.Vector3(), outward = new THREE.Vector3();
  const set = (mesh, index, rotation) => mesh.setMatrixAt(index, matrix.compose(outward.set(0, 0, 0.055).applyQuaternion(rotation).add(place), rotation, one));
  const pose = (elapsed, origin) => {
    let moving = false;
    for (let index = 0; index < count; index++) {
      const x = (index % columns + 0.5) * tileWidth - width / 2, y = (Math.floor(index / columns) + 0.5) * tileHeight - height / 2;
      const part = clamp((elapsed - Math.hypot(x - origin.x, y - origin.y) * SPREAD_MS) / TURN_MS), turned = ease(part);
      if (part < 1) moving = true;
      axis.set(origin.y - y, x - origin.x, 0);
      if (axis.lengthSq() < 1e-6) axis.set(1, 0, 0);
      axis.normalize();
      place.set(x, y, Math.sin(part * Math.PI) * LIFT);
      turn.setFromAxisAngle(axis, turned * Math.PI);
      if (part < 1) set(front, index, turn); else front.setMatrixAt(index, hidden);
      side.copy(turn);
      turn.multiply(half.setFromAxisAngle(axis, Math.PI));
      if (turned > 0.5) side.copy(turn);
      if (part > 0) set(reverse, index, part < 1 ? turn : turn.identity()); else reverse.setMatrixAt(index, hidden);
      sides.setMatrixAt(index, part > 0 && part < 1 ? matrix.compose(place, side, one) : hidden);
    }
    for (const mesh of [front, reverse, sides]) mesh.instanceMatrix.needsUpdate = true;
    return moving;
  };
  return { group, front, reverse, plate, pose };
}

export async function mountHero({ canvas, stage, look }) {
  const tall = stage.clientWidth < 640, width = tall ? 13 : 16, height = tall ? 13 : 10;
  const set = studio(canvas), { renderer, scene, camera } = set;
  const app = tiles({ width, height, columns: tall ? 16 : 20, rows: tall ? 16 : 12 });
  scene.add(app.group);
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.ShadowMaterial({ color: 0x0a1020, opacity: 0.24 }));
  wall.position.z = -3.2;
  wall.receiveShadow = true;
  scene.add(wall);

  const loader = new THREE.TextureLoader(), textures = new Map();
  const texture = name => {
    if (!textures.has(name)) textures.set(name, loader.loadAsync(`assets/looks/${name}${tall ? "-tall" : ""}.webp`).then(loaded => {
      loaded.colorSpace = THREE.SRGBColorSpace;
      loaded.anisotropy = renderer.capabilities.getMaxAnisotropy();
      renderer.initTexture(loaded);
      return loaded;
    }));
    return textures.get(name);
  };
  let shown = look, started = null, origin = { x: 0, y: -height / 2 + 0.4 };
  app.front.material.map = app.reverse.material.map = await texture(look);
  app.pose(0, origin);

  const pointer = { x: 0, y: 0 }, tilt = { x: 0, y: 0 };
  addEventListener("pointermove", event => { pointer.x = event.clientX / innerWidth - 0.5; pointer.y = event.clientY / innerHeight - 0.5; }, { passive: true });
  const born = performance.now();
  const draw = now => {
    resize(set, canvas);
    const box = stage.getBoundingClientRect(), frame = canvas.getBoundingClientRect(), unit = box.width / width;
    const middle = { x: box.left + box.width / 2 - frame.left - frame.width / 2, y: frame.top + frame.height / 2 - box.top - box.height / 2 };
    camera.position.set(-middle.x / unit, -middle.y / unit, frame.height / unit / (2 * LENS));
    tilt.x += (pointer.y - tilt.x) * 0.06;
    tilt.y += (pointer.x - tilt.y) * 0.06;
    const arrive = 1 - (1 - clamp((now - born) / 1600)) ** 4;
    app.group.rotation.set(-0.06 - tilt.x * 0.22 - (1 - arrive) * 0.6, 0.1 * Math.sin(now / 3600) + tilt.y * 0.36 + (1 - arrive) * 0.5, 0);
    app.group.position.z = (1 - arrive) * -6;
    if (started !== null && !app.pose(now - started, origin)) {
      app.front.material.map = app.reverse.material.map;
      app.pose(0, origin);
      started = null;
    }
    renderer.render(scene, camera);
  };
  resize(set, canvas);
  draw(performance.now());
  whileVisible(canvas, draw);

  return {
    async show(name, at) {
      const next = await texture(name);
      if (name === shown) return;
      if (started !== null) app.front.material.map = app.reverse.material.map;
      shown = name;
      const box = stage.getBoundingClientRect(), unit = box.width / width;
      if (at) origin = { x: (at.x - box.left - box.width / 2) / unit, y: (box.top + box.height / 2 - at.y) / unit };
      app.reverse.material.map = next;
      const night = ["dark", "forest", "terminal"].includes(name);
      wall.material.opacity = night ? 0.5 : 0.24;
      app.plate.material.color.set(night ? "#23272c" : "#c3c8ce");
      started = performance.now();
    },
    warm: names => names.reduce((before, name) => before.then(() => texture(name)), Promise.resolve()),
  };
}

export async function mountCube(canvas) {
  const set = studio(canvas), { renderer, scene, camera } = set, group = new THREE.Group(), size = 3.4;
  const block = new THREE.Mesh(new RoundedBoxGeometry(size, size, size, 10, size * 0.17), new THREE.MeshPhysicalMaterial({ color: "#0d0e10", roughness: 0.32, clearcoat: 0.7, clearcoatRoughness: 0.2 }));
  block.castShadow = true;
  group.add(block);
  const letter = await new THREE.TextureLoader().loadAsync("assets/m.webp");
  const ink = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { letter: { value: letter }, color: { value: new THREE.Color(LIME) } },
    vertexShader: "varying vec2 at; void main() { at = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: "uniform sampler2D letter; uniform vec3 color; varying vec2 at; void main() { gl_FragColor = vec4(color, texture2D(letter, at).a);\n#include <colorspace_fragment>\n}" });
  for (const [x, y] of [[0, 0], [0, Math.PI / 2], [0, Math.PI], [0, -Math.PI / 2], [-Math.PI / 2, 0], [Math.PI / 2, 0]]) {
    const side = new THREE.Group(), mark = new THREE.Mesh(new THREE.PlaneGeometry(size * 0.92, size * 0.92), ink);
    mark.position.z = size / 2 + 0.006;
    side.rotation.set(x, y, 0);
    side.add(mark);
    group.add(side);
  }
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.ShadowMaterial({ color: 0x1a2400, opacity: 0.26 }));
  wall.position.z = -3;
  wall.receiveShadow = true;
  scene.add(group, wall);
  camera.position.z = 15;
  const spin = { x: 0.24, y: -0.5, speed: 0 };
  let held = null;
  canvas.addEventListener("pointerdown", event => { held = event.clientX; canvas.setPointerCapture(event.pointerId); });
  canvas.addEventListener("pointermove", event => { if (held === null) return; spin.speed = (event.clientX - held) * 0.008; held = event.clientX; });
  for (const end of ["pointerup", "pointercancel"]) canvas.addEventListener(end, () => { held = null; });
  whileVisible(canvas, now => {
    resize(set, canvas);
    spin.speed += ((held === null ? 0.004 : 0) - spin.speed) * 0.05;
    spin.y += spin.speed;
    group.rotation.set(spin.x, spin.y, 0);
    group.position.y = Math.sin(now / 1100) * 0.1;
    renderer.render(scene, camera);
  });
}

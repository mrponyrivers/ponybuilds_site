// Pony Builds · Plan → 3D
// app.js: UI + 3D scene + walk / dollhouse / auto-tour + GLB download.
import * as THREE from "three";
import { OrbitControls } from "../vendor/addons/OrbitControls.js";
import { GLTFExporter } from "../vendor/addons/GLTFExporter.js";
import { T, imageToGray, detectPlan, toRects, drawOverlay } from "./detect.js";

const $ = (s) => document.querySelector(s);
const state = { img: null, gray: null, model: null, mode: "dollhouse", built: false };
const WALL_H = 2.7, EYE = 1.6, DOOR_H = 2.1, SILL = 0.9, HEAD = 2.2, RADIUS = 0.22;

// ---------- renderer / scene ----------
const view = $("#view");
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
view.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color("#07090a");
scene.fog = new THREE.Fog("#07090a", 30, 70);
const camera = new THREE.PerspectiveCamera(55, 1, 0.05, 200);
const orbit = new OrbitControls(camera, renderer.domElement);
orbit.enableDamping = true; orbit.maxPolarAngle = Math.PI * 0.48;

scene.add(new THREE.HemisphereLight("#dfe8ff", "#2a2018", 1.1));
const sun = new THREE.DirectionalLight("#fff3e0", 2.2);
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0004; scene.add(sun); scene.add(sun.target);

// ground grid (Pony Builds green)
const grid = new THREE.GridHelper(120, 120, "#1f5f12", "#10240c");
grid.position.y = -0.01; scene.add(grid);

let house = new THREE.Group(); scene.add(house);
const SKY = new THREE.Color("#bcd7ea"), NIGHT = new THREE.Color("#07090a");
const lawn = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: "#4d6b3a", roughness: 1 }));
lawn.rotation.x = -Math.PI / 2; lawn.position.y = -0.03; lawn.visible = false; lawn.receiveShadow = true; scene.add(lawn);
let ceiling = null, roomLights = [], wallTops = null;

function resize() {
  const r = view.getBoundingClientRect();
  renderer.setSize(r.width, r.height, false);
  camera.aspect = r.width / Math.max(1, r.height); camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(view);

// ---------- procedural textures ----------
function canvasTex(draw, size = 512, repeat = 1) {
  const c = document.createElement("canvas"); c.width = c.height = size;
  draw(c.getContext("2d"), size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8; t.repeat.set(repeat, repeat); return t;
}
const woodTex = canvasTex((g, s) => {
  const plank = s / 6;
  for (let i = 0; i < 6; i++) {
    const base = 120 + Math.random() * 40;
    g.fillStyle = `rgb(${base + 40},${base},${base - 50})`; g.fillRect(0, i * plank, s, plank);
    for (let k = 0; k < 40; k++) {
      g.strokeStyle = `rgba(60,35,15,${Math.random() * 0.15})`; g.beginPath();
      const y = i * plank + Math.random() * plank; g.moveTo(0, y);
      g.bezierCurveTo(s / 3, y + 3, s * 2 / 3, y - 3, s, y); g.stroke();
    }
    g.fillStyle = "rgba(30,18,8,.55)"; g.fillRect(0, i * plank, s, 2);
    g.fillRect(((i * 197) % s), i * plank, 2, plank);
  }
});
const tileTex = canvasTex((g, s) => {
  g.fillStyle = "#d9dcdc"; g.fillRect(0, 0, s, s);
  const n = 4, t = s / n;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const v = 210 + Math.random() * 25; g.fillStyle = `rgb(${v},${v + 2},${v + 3})`;
    g.fillRect(x * t + 2, y * t + 2, t - 4, t - 4);
  }
});
const mats = {
  wall: new THREE.MeshStandardMaterial({ color: "#eceae4", roughness: 0.92 }),
  wallTop: new THREE.MeshStandardMaterial({ color: "#39ff14", roughness: 0.6, emissive: "#0c3a04" }),
  wood: new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.65 }),
  tile: new THREE.MeshStandardMaterial({ map: tileTex, roughness: 0.4 }),
  glass: new THREE.MeshPhysicalMaterial({ color: "#a8e6ff", transparent: true, opacity: 0.28, roughness: 0.05, metalness: 0, side: THREE.DoubleSide }),
  frame: new THREE.MeshStandardMaterial({ color: "#2b2f33", roughness: 0.5 }),
  ceiling: new THREE.MeshStandardMaterial({ color: "#f4f2ee", roughness: 1, side: THREE.BackSide }),
};

// ---------- build 3D from the detected grid ----------
function cellToWorld(model, gx, gy) {
  const [bx0, by0, bx1, by1] = model.bbox, m = model.mpc;
  return [(gx - (bx0 + bx1 + 1) / 2) * m, (gy - (by0 + by1 + 1) / 2) * m];
}
function addBoxes(group, rects, model, y0, y1, mat, cast = true) {
  if (!rects.length) return;
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mesh = new THREE.InstancedMesh(geo, mat, rects.length);
  const M = new THREE.Matrix4(), m = model.mpc;
  rects.forEach((r, i) => {
    const [x0, z0] = cellToWorld(model, r[0], r[1]);
    const sx = (r[2] - r[0]) * m, sz = (r[3] - r[1]) * m;
    M.compose(new THREE.Vector3(x0 + sx / 2, (y0 + y1) / 2, z0 + sz / 2), new THREE.Quaternion(),
      new THREE.Vector3(sx, y1 - y0, sz));
    mesh.setMatrixAt(i, M);
  });
  mesh.castShadow = cast; mesh.receiveShadow = true; group.add(mesh);
  return mesh;
}

function build(model) {
  scene.remove(house); house = new THREE.Group(); scene.add(house);
  roomLights.forEach(l => scene.remove(l)); roomLights = [];
  const { gw, gh, grid: G, room } = model;
  const is = (t) => (i) => G[i] === t;

  addBoxes(house, toRects(gw, gh, is(T.WALL)), model, 0, WALL_H, mats.wall);
  wallTops = addBoxes(house, toRects(gw, gh, is(T.WALL)), model, WALL_H, WALL_H + 0.02, mats.wallTop, false);
  const doorR = toRects(gw, gh, is(T.DOOR));
  addBoxes(house, doorR, model, DOOR_H, WALL_H, mats.wall);
  const winR = toRects(gw, gh, is(T.WINDOW));
  addBoxes(house, winR, model, 0, SILL, mats.wall);
  addBoxes(house, winR, model, HEAD, WALL_H, mats.wall);
  addBoxes(house, winR, model, SILL, SILL + 0.05, mats.frame);
  // glass: a thin pane in the middle of each window run
  const panes = winR.map(r => {
    const w = r[2] - r[0], h = r[3] - r[1];
    return w >= h ? [r[0], r[1] + Math.floor(h / 2), r[2], r[1] + Math.floor(h / 2) + 1]
                  : [r[0] + Math.floor(w / 2), r[1], r[0] + Math.floor(w / 2) + 1, r[3]];
  });
  const glass = addBoxes(house, panes, model, SILL + 0.05, HEAD, mats.glass, false);
  if (glass) glass.renderOrder = 2;

  // floors: big rooms get wood, small rooms (baths) get tiles
  const floorCells = (i) => room[i] >= 0 || G[i] === T.DOOR;
  const sizes = model.rooms.map(r => r.area);
  const small = (id) => sizes[id] < 11;
  addBoxes(house, toRects(gw, gh, (i) => floorCells(i) && !(room[i] >= 0 && small(room[i]))), model, -0.02, 0, mats.wood, false);
  addBoxes(house, toRects(gw, gh, (i) => room[i] >= 0 && small(room[i])), model, -0.02, 0, mats.tile, false);

  // ceiling (only seen from inside: walk + tour)
  const [bx0, by0, bx1, by1] = model.bbox;
  const W = (bx1 - bx0 + 1) * model.mpc, D = (by1 - by0 + 1) * model.mpc;
  ceiling = new THREE.Mesh(new THREE.BoxGeometry(W, 0.02, D), mats.ceiling);
  ceiling.position.y = WALL_H + 0.01; ceiling.visible = false; house.add(ceiling);

  // a warm light in each room (used inside)
  model.rooms.slice(0, 8).forEach(r => {
    const [x, z] = cellToWorld(model, r.cx, r.cy);
    const l = new THREE.PointLight("#ffe2b8", 3.2, 9, 1.6); l.position.set(x, 2.3, z);
    l.visible = false; scene.add(l); roomLights.push(l);
  });

  const span = Math.max(W, D);
  sun.position.set(span * 0.6, span * 1.2, span * 0.45);
  Object.assign(sun.shadow.camera, { left: -span, right: span, top: span, bottom: -span, far: span * 4 });
  sun.shadow.camera.updateProjectionMatrix();
  state.built = true;
  setMode("dollhouse", true);
  $("#stats").textContent =
    `${model.rooms.length} rooms · ${model.doorCount} doors & openings · ${model.windowCount} windows · ` +
    `${model.buildingWidth.toFixed(1)} × ${model.buildingDepth.toFixed(1)} m`;
}

// ---------- walking (keyboard, mouse, touch) ----------
const keys = {}, look = { yaw: 0, pitch: 0 };
const walkPos = new THREE.Vector3();
addEventListener("keydown", e => { keys[e.code] = true; });
addEventListener("keyup", e => { keys[e.code] = false; });

function walkable(x, z) { // world -> grid; walls and windows block, doors don't
  const m = state.model; if (!m) return false;
  const [bx0, by0, bx1, by1] = m.bbox;
  for (const [dx, dz] of [[0, 0], [RADIUS, 0], [-RADIUS, 0], [0, RADIUS], [0, -RADIUS]]) {
    const gx = Math.floor((x + dx) / m.mpc + (bx0 + bx1 + 1) / 2);
    const gy = Math.floor((z + dz) / m.mpc + (by0 + by1 + 1) / 2);
    if (gx < 0 || gy < 0 || gx >= m.gw || gy >= m.gh) return false;
    const t = m.grid[gy * m.gw + gx];
    if (t === T.WALL || t === T.WINDOW) return false;
  }
  return true;
}

renderer.domElement.addEventListener("click", () => {
  if (state.mode === "walk" && !matchMedia("(pointer: coarse)").matches) renderer.domElement.requestPointerLock?.();
});
addEventListener("mousemove", e => {
  if (state.mode !== "walk" || document.pointerLockElement !== renderer.domElement) return;
  look.yaw -= e.movementX * 0.0022; look.pitch = THREE.MathUtils.clamp(look.pitch - e.movementY * 0.0022, -1.2, 1.2);
});
// touch: left half = move stick, right half = look
const touch = { move: null, look: null };
renderer.domElement.addEventListener("touchstart", e => {
  if (state.mode !== "walk") return;
  for (const t of e.changedTouches) {
    const left = t.clientX < innerWidth / 2;
    const rec = { id: t.identifier, x: t.clientX, y: t.clientY, dx: 0, dy: 0 };
    if (left && !touch.move) touch.move = rec; else if (!left && !touch.look) touch.look = rec;
  }
}, { passive: true });
renderer.domElement.addEventListener("touchmove", e => {
  for (const t of e.changedTouches) {
    if (touch.move?.id === t.identifier) { touch.move.dx = t.clientX - touch.move.x; touch.move.dy = t.clientY - touch.move.y; }
    if (touch.look?.id === t.identifier) {
      look.yaw -= (t.clientX - touch.look.x) * 0.005; look.pitch = THREE.MathUtils.clamp(look.pitch - (t.clientY - touch.look.y) * 0.005, -1.2, 1.2);
      touch.look.x = t.clientX; touch.look.y = t.clientY;
    }
  }
}, { passive: true });
renderer.domElement.addEventListener("touchend", e => {
  for (const t of e.changedTouches) { if (touch.move?.id === t.identifier) touch.move = null; if (touch.look?.id === t.identifier) touch.look = null; }
});

function stepWalk(dt) {
  let f = 0, s = 0;
  if (keys.KeyW || keys.ArrowUp) f += 1; if (keys.KeyS || keys.ArrowDown) f -= 1;
  if (keys.KeyD) s += 1; if (keys.KeyA) s -= 1;
  if (keys.ArrowLeft) look.yaw += dt * 1.8; if (keys.ArrowRight) look.yaw -= dt * 1.8;
  if (touch.move) { f -= THREE.MathUtils.clamp(touch.move.dy / 60, -1, 1); s += THREE.MathUtils.clamp(touch.move.dx / 60, -1, 1); }
  const speed = (keys.ShiftLeft ? 2.6 : 1.5) * dt;
  const fx = -Math.sin(look.yaw), fz = -Math.cos(look.yaw);
  const nx = walkPos.x + (fx * f + -fz * s) * speed, nz = walkPos.z + (fz * f + fx * s) * speed;
  if (walkable(nx, walkPos.z)) walkPos.x = nx;
  if (walkable(walkPos.x, nz)) walkPos.z = nz;
  placeEye();
}
function placeEye() {
  camera.position.set(walkPos.x, EYE, walkPos.z);
  camera.rotation.set(look.pitch, look.yaw, 0, "YXZ");
}

// ---------- auto tour: A* through every room ----------
function astar(m, a, b) {
  const { gw, gh, grid: G } = m, open = [a], came = new Int32Array(gw * gh).fill(-1);
  const g = new Float32Array(gw * gh).fill(Infinity); g[a] = 0;
  const hfun = (i) => Math.hypot(i % gw - b % gw, ((i / gw) | 0) - ((b / gw) | 0));
  const pad = Math.max(1, Math.floor(0.3 / m.mpc));
  const ok = (i) => { // keep away from walls
    const x = i % gw, y = (i / gw) | 0;
    for (let dy = -pad; dy <= pad; dy++) for (let dx = -pad; dx <= pad; dx++) {
      const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= gw || yy >= gh) return false;
      const t = G[yy * gw + xx]; if (t === T.WALL || t === T.WINDOW) return false;
    }
    return !m.outside[i];
  };
  while (open.length) {
    let bi = 0; for (let k = 1; k < open.length; k++) if (g[open[k]] + hfun(open[k]) < g[open[bi]] + hfun(open[bi])) bi = k;
    const cur = open.splice(bi, 1)[0];
    if (cur === b) { const p = [cur]; let c = cur; while (came[c] !== -1) { c = came[c]; p.push(c); } return p.reverse(); }
    const x = cur % gw;
    for (const [n, cost] of [[x > 0 ? cur - 1 : -1, 1], [x < gw - 1 ? cur + 1 : -1, 1], [cur - gw, 1], [cur + gw, 1]]) {
      if (n < 0 || n >= gw * gh || !ok(n)) continue;
      const ng = g[cur] + cost; if (ng < g[n]) { g[n] = ng; came[n] = cur; if (!open.includes(n)) open.push(n); }
    }
  }
  return null;
}
function nearestFree(m, gx, gy) {
  for (let r = 0; r < 40; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    const x = Math.round(gx) + dx, y = Math.round(gy) + dy; if (x < 0 || y < 0 || x >= m.gw || y >= m.gh) continue;
    const i = y * m.gw + x; if (m.room[i] >= 0 && walkable(...cellToWorld(m, x + 0.5, y + 0.5))) return i;
  }
  return -1;
}
let tour = null;
// Best spot to film a room: a free cell well away from walls, far from the room centre (a corner view).
function viewpoint(m, r) {
  const pad = Math.max(1, Math.floor(0.55 / m.mpc)); let best = -1, bd = -1;
  for (let i = 0; i < m.gw * m.gh; i++) {
    if (m.room[i] !== r.id) continue;
    const x = i % m.gw, y = (i / m.gw) | 0; let clear = true;
    for (let dy = -pad; dy <= pad && clear; dy += pad) for (let dx = -pad; dx <= pad; dx += pad) {
      const j = (y + dy) * m.gw + x + dx; if (m.room[j] !== r.id) { clear = false; break; }
    }
    if (!clear) continue;
    const dd = Math.hypot(x - r.cx, y - r.cy) * (0.6 + 0.4 * Math.random() * 0); // deterministic
    if (dd > bd) { bd = dd; best = i; }
  }
  return best >= 0 ? best : nearestFree(m, r.cx, r.cy);
}
function makeTour() {
  const m = state.model, segs = [];
  const toW = (i) => { const [x, z] = cellToWorld(m, i % m.gw + 0.5, ((i / m.gw) | 0) + 0.5); return new THREE.Vector3(x, EYE, z); };
  const centre = (r) => { const [x, z] = cellToWorld(m, r.cx + 0.5, r.cy + 0.5); return new THREE.Vector3(x, EYE, z); };
  // room order: start in the biggest room, then always the closest unvisited one
  const left = [...m.rooms].sort((a, b) => b.area - a.area);
  let cur = left.shift(), at = viewpoint(m, cur);
  const pan = (r, i) => {
    const p = toW(i), c = centre(r), yaw = Math.atan2(-(c.x - p.x), -(c.z - p.z));
    segs.push({ type: "pan", pos: p, yaw0: yaw - 0.55, yaw1: yaw + 0.55, dur: 4.2, look: c });
  };
  pan(cur, at);
  while (left.length) {
    let best = null, bp = null, bv = -1;
    for (const r of left) { const v = viewpoint(m, r); const pth = astar(m, at, v); if (pth && (!bp || pth.length < bp.length)) { bp = pth; best = r; bv = v; } }
    if (!bp) break;
    const pts = bp.map(toW);
    for (let pass = 0; pass < 6; pass++) for (let k = 1; k < pts.length - 1; k++) pts[k].lerp(pts[k - 1].clone().add(pts[k + 1]).multiplyScalar(0.5), 0.5);
    const step = Math.max(2, Math.round(0.3 / m.mpc));
    const curve = new THREE.CatmullRomCurve3(pts.filter((_, k) => k % step === 0 || k === pts.length - 1), false, "centripetal");
    segs.push({ type: "walk", curve, len: curve.getLength(), dur: curve.getLength() / 1.1, look: centre(best) });
    pan(best, bv); at = bv; left.splice(left.indexOf(best), 1);
  }
  const total = segs.reduce((a, g) => a + g.dur, 0);
  return { segs, i: 0, t: 0, total, done: 0, len: total };
}
function tourPose(tr, timeSec) { // pure: where the camera should be at a given time
  let acc = 0;
  for (const g of tr.segs) {
    if (timeSec <= acc + g.dur || g === tr.segs[tr.segs.length - 1]) {
      const u = Math.min(1, Math.max(0, (timeSec - acc) / g.dur));
      if (g.type === "pan") {
        const e = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2;
        return { pos: g.pos, yaw: g.yaw0 + (g.yaw1 - g.yaw0) * e };
      }
      const len = g.len, p = g.curve.getPointAt(u);
      const ahead = new THREE.Vector3();
      for (let k = 1; k <= 6; k++) ahead.add(g.curve.getPointAt(Math.min(1, u + (k * 0.35) / len)));
      ahead.multiplyScalar(1 / 6);
      // in the last metre, turn towards the next room's centre
      const w = Math.max(0, 1 - (len * (1 - u)) / 1.2);
      ahead.lerp(g.look, w);
      return { pos: p, yaw: Math.atan2(-(ahead.x - p.x), -(ahead.z - p.z)) };
    }
    acc += g.dur;
  }
}
function stepTour(dt) {
  if (!tour) return;
  if (rec && rec.ending) return; // holding the end card while recording
  tour.done = Math.min(tour.total, tour.done + dt * (state.tourSpeed || 1));
  const pose = tourPose(tour, tour.done);
  walkPos.copy(pose.pos);
  let d = pose.yaw - look.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
  look.yaw += d * Math.min(1, dt * 3.2);
  look.pitch += (-0.05 - look.pitch) * Math.min(1, dt * 2); placeEye();
  $("#tourbar").style.width = (tour.done / tour.total * 100).toFixed(1) + "%";
  if (tour.done >= tour.total) { if (rec) return finishRecording(); setMode("dollhouse"); }
}

// ---------- modes ----------
function setMode(mode, reframe = false) {
  state.mode = mode;
  document.querySelectorAll("[data-mode]").forEach(b => b.classList.toggle("on", b.dataset.mode === mode));
  const inside = mode !== "dollhouse";
  if (ceiling) ceiling.visible = inside;
  if (wallTops) wallTops.visible = !inside;
  roomLights.forEach(l => (l.visible = inside));
  grid.visible = !inside; orbit.enabled = !inside; lawn.visible = inside;
  scene.background = inside ? SKY : NIGHT; scene.fog.color.copy(inside ? SKY : NIGHT);
  $("#hint").textContent = {
    dollhouse: "Drag to spin · scroll to zoom",
    walk: matchMedia("(pointer: coarse)").matches ? "Left thumb: walk · right thumb: look" : "Click the view, then W A S D to walk · mouse to look · Esc to stop",
    tour: "Auto tour: walking through every room…",
  }[mode];
  $("#tourwrap").style.display = mode === "tour" ? "block" : "none";
  if (mode === "dollhouse") {
    document.exitPointerLock?.();
    if (reframe || !inside) {
      const m = state.model; const span = Math.max(m.buildingWidth, m.buildingDepth);
      camera.position.set(span * 0.55, span * 0.95, span * 0.85); orbit.target.set(0, 0, 0); orbit.update();
    }
  } else {
    const m = state.model, start = nearestFree(m, m.rooms[0].cx, m.rooms[0].cy);
    if (start >= 0) { const [x, z] = cellToWorld(m, start % m.gw + 0.5, ((start / m.gw) | 0) + 0.5); walkPos.set(x, EYE, z); }
    look.pitch = 0; placeEye();
    if (mode === "tour") {
      tour = makeTour();
      const p0 = tourPose(tour, 0); walkPos.copy(p0.pos); look.yaw = p0.yaw; placeEye();
    } else tour = null;
  }
}
document.querySelectorAll("[data-mode]").forEach(b => b.addEventListener("click", () => state.built && setMode(b.dataset.mode)));

// ---------- loop ----------
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(0.05, clock.getDelta());
  if (state.manual) return; // frame-by-frame capture (videos): frames are drawn by grabFrame()
  if (state.mode === "walk") stepWalk(dt);
  else if (state.mode === "tour") stepTour(dt);
  else orbit.update();
  renderer.render(scene, camera);
  if (rec) drawRecFrame();
});

// ---------- loading a plan ----------
async function loadImage(src) {
  const img = new Image(); img.crossOrigin = "anonymous"; img.src = src;
  await img.decode(); return img;
}
async function analyse(img, buildingWidth) {
  state.img = img;
  const { gray, w, h } = imageToGray(img);
  state.gray = { gray, w, h };
  $("#status").textContent = "Finding walls, doors and windows…";
  await new Promise(r => setTimeout(r, 30));
  const t0 = performance.now();
  const model = detectPlan(gray, w, h, buildingWidth ? { buildingWidth } : {});
  state.model = model;
  drawOverlay($("#overlay").getContext("2d"), model, img);
  $("#bw").value = model.buildingWidth.toFixed(2);
  $("#status").textContent = `Found ${model.rooms.length} rooms in ${Math.round(performance.now() - t0)} ms. Check the colours, then build.`;
  document.body.classList.add("has-plan"); $("#hint").classList.remove("start");
  $("#hint").textContent = "Check the colours on the left, then press BUILD IN 3D";
  window.__plan3d = { model, rooms: model.rooms.length }; // for automated tests
}
$("#file").addEventListener("change", async e => {
  const f = e.target.files[0]; if (!f) return;
  if (f.type === "application/pdf") { $("#status").textContent = "PDF: export the page as PNG or JPG first (PDF support comes in the kit)."; return; }
  state.planName = f.name.replace(/\.[^.]+$/, "");
  await analyse(await loadImage(URL.createObjectURL(f)));
});
const drop = $("#drop");
["dragover", "dragenter"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach(ev => drop.addEventListener(ev, () => drop.classList.remove("over")));
drop.addEventListener("drop", async e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) await analyse(await loadImage(URL.createObjectURL(f))); });
const openPicker = () => { if (!state.built) $("#file").click(); };
$("#empty").addEventListener("click", openPicker);
$("#hint").addEventListener("click", () => { if (!state.model) openPicker(); });
$("#sample").addEventListener("click", async () => (state.planName = "sample-apartment", analyse(await loadImage("samples/sample-apartment.png"))));
$("#rescale").addEventListener("click", () => state.img && analyse(state.img, parseFloat($("#bw").value)));
$("#build").addEventListener("click", () => { if (state.model) { build(state.model); document.body.classList.add("built"); } });
$("#glb").addEventListener("click", () => {
  if (!state.built) return;
  new GLTFExporter().parse(house, (buf) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([buf], { type: "model/gltf-binary" }));
    a.download = "pony-builds-plan3d.glb"; a.click();
  }, console.error, { binary: true });
});

// ---------- save & share ----------
const fileBase = () => "walkthrough-" + (state.planName || "plan").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
function saveBlob(blob, name) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
// compact the grids (run-length) so the walkthrough file stays small
const rle = (arr) => { const out = []; let v = arr[0], n = 0; for (const x of arr) { if (x === v) n++; else { out.push(v, n); v = x; n = 1; } } out.push(v, n); return out; };
const unrle = (runs, Type) => { let len = 0; for (let i = 1; i < runs.length; i += 2) len += runs[i]; const a = new Type(len); let k = 0; for (let i = 0; i < runs.length; i += 2) { a.fill(runs[i], k, k + runs[i + 1]); k += runs[i + 1]; } return a; };
function serializeModel(m) {
  return { v: 1, name: state.planName || "plan", made: new Date().toISOString().slice(0, 10),
    gw: m.gw, gh: m.gh, cell: m.cell, w: m.w, h: m.h, mpc: m.mpc, bbox: m.bbox, doorCount: m.doorCount, windowCount: m.windowCount,
    buildingWidth: m.buildingWidth, buildingDepth: m.buildingDepth,
    rooms: m.rooms.map(r => ({ id: r.id, area: r.area, cx: r.cx, cy: r.cy, cells: r.cells })),
    grid: rle(m.grid), room: rle(m.room), outside: rle(m.outside) };
}
function deserializeModel(p) {
  return { ...p, grid: unrle(p.grid, Uint8Array), room: unrle(p.room, Int16Array), outside: unrle(p.outside, Uint8Array) };
}
const toDataUrl = (text, type = "text/javascript") => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(new Blob([text], { type })); });
async function exportWalkthrough() {
  if (!state.built) return;
  const btn = $("#savehtml"), label = btn.textContent; btn.textContent = "Packing the file…";
  try {
    const get = (rel) => fetch(new URL(rel, import.meta.url)).then(r => { if (!r.ok) throw new Error(rel); return r.text(); });
    const [three, orbitJs, gltfJs, detectJs, appJs, page] = await Promise.all([
      get("../vendor/three.module.js"), get("../vendor/addons/OrbitControls.js"), get("../vendor/addons/GLTFExporter.js"),
      get("./detect.js"), get("./app.js"), get("../index.html")]);
    const anton = await fetch(new URL("../assets/Anton-Regular.ttf", import.meta.url)).then(r => r.blob())
      .then(b => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); }));
    const map = { imports: { three: await toDataUrl(three), "plan3d/orbit": await toDataUrl(orbitJs), "plan3d/gltf": await toDataUrl(gltfJs), "plan3d/detect": await toDataUrl(detectJs) } };
    const app = appJs.replace("../vendor/addons/OrbitControls.js", "plan3d/orbit").replace("../vendor/addons/GLTFExporter.js", "plan3d/gltf")
      .replace('"./detect.js"', '"plan3d/detect"').replace(/<\/script/gi, "<\\/script");
    const project = JSON.stringify(serializeModel(state.model)).replace(/</g, "\\u003c");
    let html = page
      .replace(/<script type="importmap">[\s\S]*?<\/script>/, () => `<script type="importmap">${JSON.stringify(map)}</script>`)
      .replace(/<script type="module" src="js\/app.js"><\/script>/, () => `<script>window.__PLAN3D_PROJECT = ${project};</script>\n<script type="module">${app}</script>`)
      .replace("url(assets/Anton-Regular.ttf)", () => `url(${anton})`)
      .replace(/@font-face \{ font-family: "JetBrains Mono";[^}]*\}/, "")
      .replace("<title>Plan → 3D Walkthrough · Pony Builds</title>", () => `<title>${(state.planName || "Home")} · 3D walkthrough</title>`);
    saveBlob(new Blob([html], { type: "text/html" }), fileBase() + ".html");
    btn.textContent = "Saved ✓"; setTimeout(() => (btn.textContent = label), 2500);
  } catch (e) { console.error(e); btn.textContent = "Couldn't pack the file, try again"; setTimeout(() => (btn.textContent = label), 3000); }
}

// tour video, recorded right in the browser
let rec = null;
function pickMime() {
  for (const t of ["video/mp4;codecs=avc1.42E01E", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"])
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(t)) return t;
  return "";
}
function drawRecFrame() {
  const { g, W, H } = rec;
  if (rec.ending) { // end card
    g.fillStyle = "#050606"; g.fillRect(0, 0, W, H);
    g.fillStyle = "#f4f8f2"; g.font = `${Math.round(H / 7)}px Anton, Impact, sans-serif`; g.textAlign = "center";
    g.fillText((state.planName || "3D walkthrough").replace(/[-_]+/g, " ").toUpperCase().slice(0, 28), W / 2, H * 0.46);
    g.fillStyle = "#39ff14"; g.font = `${Math.round(H / 26)}px ui-monospace, monospace`;
    g.fillText("Made with ponybuilds.com/tools/plan3d", W / 2, H * 0.6);
    return;
  }
  g.drawImage(renderer.domElement, 0, 0, W, H);
  g.font = `${Math.round(H / 40)}px ui-monospace, monospace`; g.textAlign = "right";
  g.fillStyle = "rgba(0,0,0,.55)"; g.fillRect(W - H * 0.44, H - H * 0.075, H * 0.42, H * 0.055);
  g.fillStyle = "#39ff14"; g.fillText("ponybuilds.com", W - H * 0.04, H - H * 0.036);
}
function startRecording() {
  if (!state.built || rec) return;
  const mime = pickMime();
  if (!mime || !HTMLCanvasElement.prototype.captureStream) { $("#hint").textContent = "This browser can't record video. Try Chrome or Safari."; return; }
  const W = 1280, H = 720, c = document.createElement("canvas"); c.width = W; c.height = H;
  rec = { g: c.getContext("2d"), W, H, chunks: [], mime, ending: false };
  renderer.setPixelRatio(1); renderer.setSize(W, H, false); camera.aspect = W / H; camera.updateProjectionMatrix();
  const stream = c.captureStream(30);
  rec.mr = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
  rec.mr.ondataavailable = e => e.data.size && rec.chunks.push(e.data);
  rec.mr.onstop = () => {
    const blob = new Blob(rec.chunks, { type: mime.split(";")[0] });
    saveBlob(blob, fileBase() + "-tour." + (mime.includes("mp4") ? "mp4" : "webm"));
    window.__plan3dLastVideo = { size: blob.size, type: blob.type };
    rec = null; document.body.classList.remove("recording");
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); resize(); setMode("dollhouse");
    $("#savevideo").textContent = "Saved ✓"; setTimeout(() => ($("#savevideo").textContent = "Tour video"), 2500);
  };
  rec.mr.start(500); document.body.classList.add("recording");
  $("#savevideo").textContent = "● Recording the tour…";
  setMode("tour"); $("#hint").textContent = "Recording the tour. Keep this tab open until it finishes.";
}
function finishRecording() {
  if (!rec || rec.ending) return;
  rec.ending = true; drawRecFrame();
  setTimeout(() => rec && rec.mr.state !== "inactive" && rec.mr.stop(), 1800);
}
$("#savehtml").addEventListener("click", exportWalkthrough);
$("#savevideo").addEventListener("click", startRecording);

// opened from a saved walkthrough file: build straight away, no upload needed
if (window.__PLAN3D_PROJECT) {
  const p = window.__PLAN3D_PROJECT;
  state.planName = p.name; state.model = deserializeModel(p);
  document.body.classList.add("viewer", "has-plan", "built"); $("#hint").classList.remove("start");
  $("#viewer-title").textContent = p.name.replace(/[-_]+/g, " ");
  $("#viewer-date").textContent = "Saved " + p.made;
  build(state.model);
}
resize();
window.__plan3dApi = { serializeModel, startRecording, finishRecording, getRec: () => rec, grabFrame: () => { renderer.render(scene, camera); renderer.shadowMap.autoUpdate = false; return renderer.domElement.toDataURL('image/jpeg', 0.9); }, setMode, analyse, loadImage, build: () => build(state.model), state, look, walkPos, keys, getTour: () => tour, spin: (a, elev = 0.95, dist = 1) => { const m = state.model, span = Math.max(m.buildingWidth, m.buildingDepth) * dist; camera.position.set(Math.sin(a) * span, span * elev, Math.cos(a) * span); camera.lookAt(0, 0, 0); orbit.target.set(0, 0, 0); }, seekTourSmooth: (sec, dt) => { if (!tour) return; tour.done = sec; const p = tourPose(tour, sec); walkPos.copy(p.pos); let d = p.yaw - look.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); look.yaw += d * Math.min(1, dt * 3.2); look.pitch = -0.05; placeEye(); $("#tourbar").style.width = (sec / tour.total * 100).toFixed(1) + "%"; }, seekTour: (sec) => { if (!tour) return; tour.done = sec; const p = tourPose(tour, sec); walkPos.copy(p.pos); look.yaw = p.yaw; look.pitch = -0.05; placeEye(); }, orbit, camera };

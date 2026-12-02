// Pony Builds · Plan → 3D
// detect.js: turns a floor-plan image into a grid of walls, doors, windows and rooms.
// No AI bill, no server: plain computer vision that runs in the browser.

export const T = { EMPTY: 0, WALL: 1, DOOR: 2, WINDOW: 3 };

/** Read an <img> into a grayscale buffer, long side scaled to `target` px. */
export function imageToGray(img, target = 1400) {
  const s = target / Math.max(img.naturalWidth, img.naturalHeight);
  const w = Math.round(img.naturalWidth * s), h = Math.round(img.naturalHeight * s);
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.fillStyle = "#fff"; g.fillRect(0, 0, w, h);
  g.drawImage(img, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) gray[i] = (d[i*4] * 0.299 + d[i*4+1] * 0.587 + d[i*4+2] * 0.114) | 0;
  return { gray, w, h };
}

/** Otsu threshold: splits ink from paper automatically. */
function otsu(gray) {
  const hist = new Float64Array(256);
  for (const v of gray) hist[v]++;
  const n = gray.length; let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, th = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = n - wB; if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; th = t; }
  }
  return Math.min(th, 200);
}

// Fast square erosion / dilation using a summed-area table.
function integral(mask, w, h) {
  const I = new Uint32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += mask[y*w + x];
      I[(y+1)*(w+1) + x+1] = I[y*(w+1) + x+1] + row;
    }
  }
  return I;
}
function boxSum(I, w, x0, y0, x1, y1) { // inclusive-exclusive
  const W = w + 1;
  return I[y1*W + x1] - I[y0*W + x1] - I[y1*W + x0] + I[y0*W + x0];
}
function erode(mask, w, h, k) {
  const I = integral(mask, w, h), r = k >> 1, out = new Uint8Array(w * h), full = k * k;
  for (let y = r; y < h - r; y++) for (let x = r; x < w - r; x++)
    out[y*w + x] = boxSum(I, w, x - r, y - r, x - r + k, y - r + k) === full ? 1 : 0;
  return out;
}
function dilate(mask, w, h, k) {
  const I = integral(mask, w, h), r = k >> 1, out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r);
    const x1 = Math.min(w, x - r + k), y1 = Math.min(h, y - r + k);
    out[y*w + x] = boxSum(I, w, x0, y0, x1, y1) > 0 ? 1 : 0;
  }
  return out;
}

/** Keep only connected blobs big enough to be walls (drops text, arrows, logos). */
function dropSmallBlobs(mask, w, h, minSpan) {
  const lab = new Int32Array(w * h).fill(-1), out = new Uint8Array(w * h);
  const stack = [];
  for (let i = 0; i < w * h; i++) {
    if (!mask[i] || lab[i] !== -1) continue;
    let minx = 1e9, miny = 1e9, maxx = -1, maxy = -1; const px = [];
    stack.push(i); lab[i] = i;
    while (stack.length) {
      const j = stack.pop(); px.push(j);
      const x = j % w, y = (j / w) | 0;
      if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
      for (const n of [j-1, j+1, j-w, j+w]) {
        if (n < 0 || n >= w*h || lab[n] !== -1 || !mask[n]) continue;
        if ((n === j-1 && x === 0) || (n === j+1 && x === w-1)) continue;
        lab[n] = i; stack.push(n);
      }
    }
    if (Math.max(maxx - minx, maxy - miny) >= minSpan) for (const j of px) out[j] = 1;
  }
  return out;
}

/**
 * Main entry. Returns a grid model of the plan.
 * opts.cell: grid cell size in analysis pixels.
 */
export function detectPlan(gray, w, h, opts = {}) {
  const th = otsu(gray);
  const ink = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) ink[i] = gray[i] < th ? 1 : 0;

  // 1. Walls = thick ink. Opening removes thin lines (door arcs, text, dimensions, furniture).
  const k = opts.kernel || Math.max(5, Math.round(Math.max(w, h) / 260));
  let thick = dilate(erode(ink, w, h, k), w, h, k);
  thick = dropSmallBlobs(thick, w, h, Math.round(Math.max(w, h) * 0.045));
  const thin = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) thin[i] = ink[i] && !thick[i] ? 1 : 0;

  // 2. Grid
  const c = opts.cell || 4;
  const gw = Math.ceil(w / c), gh = Math.ceil(h / c);
  const grid = new Uint8Array(gw * gh), thinCell = new Uint8Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    let t = 0, n = 0, tn = 0;
    for (let y = gy*c; y < Math.min(h, gy*c + c); y++) for (let x = gx*c; x < Math.min(w, gx*c + c); x++) {
      n++; t += thick[y*w + x]; tn += thin[y*w + x];
    }
    if (t / n >= 0.5) grid[gy*gw + gx] = T.WALL;
    if (tn > 0) thinCell[gy*gw + gx] = 1;
  }

  // 3. Scale: the thickest walls are usually exterior walls (~0.25 m).
  const runs = [];
  for (let gx = 0; gx < gw; gx++) { let r = 0; for (let gy = 0; gy <= gh; gy++) {
    if (gy < gh && grid[gy*gw + gx] === T.WALL) r++; else { if (r) runs.push(r); r = 0; } } }
  for (let gy = 0; gy < gh; gy++) { let r = 0; for (let gx = 0; gx <= gw; gx++) {
    if (gx < gw && grid[gy*gw + gx] === T.WALL) r++; else { if (r) runs.push(r); r = 0; } } }
  runs.sort((a, b) => a - b);
  const shortRuns = runs.filter(r => r <= runs[Math.floor(runs.length * 0.5)]);
  const extCells = shortRuns.length ? shortRuns[Math.floor(shortRuns.length * 0.9)] : 6;
  const autoMetersPerCell = (opts.extWall || 0.25) / Math.max(2, extCells);

  // building bounding box
  let bx0 = gw, by0 = gh, bx1 = 0, by1 = 0;
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) if (grid[gy*gw + gx] === T.WALL) {
    if (gx < bx0) bx0 = gx; if (gx > bx1) bx1 = gx; if (gy < by0) by0 = gy; if (gy > by1) by1 = gy;
  }
  const mpc = opts.buildingWidth ? opts.buildingWidth / (bx1 - bx0 + 1) : autoMetersPerCell;

  // 4. Openings: gaps inside a wall line, bounded by wall ends on both sides.
  const maxGap = Math.round(2.8 / mpc), minGap = Math.max(2, Math.round(0.5 / mpc));
  const thickLimit = Math.round(0.45 / mpc);
  const extentAcross = (gx, gy, horiz) => { // wall thickness at that cell, measured across the wall
    let n = 0;
    if (horiz) { for (let y = gy; y >= 0 && grid[y*gw+gx] === T.WALL; y--) n++; for (let y = gy+1; y < gh && grid[y*gw+gx] === T.WALL; y++) n++; }
    else { for (let x = gx; x >= 0 && grid[gy*gw+x] === T.WALL; x--) n++; for (let x = gx+1; x < gw && grid[gy*gw+x] === T.WALL; x++) n++; }
    return n;
  };
  const open = new Uint8Array(gw * gh);
  const scan = (horiz) => {
    const A = horiz ? gh : gw, B = horiz ? gw : gh;
    const idx = (a, b) => horiz ? a*gw + b : b*gw + a;
    for (let a = 0; a < A; a++) {
      let b = 0;
      while (b < B) {
        if (grid[idx(a, b)] !== T.WALL) { b++; continue; }
        while (b < B && grid[idx(a, b)] === T.WALL) b++;
        const start = b;
        while (b < B && grid[idx(a, b)] !== T.WALL) b++;
        const len = b - start;
        if (b >= B || len < minGap || len > maxGap) continue;
        const [lx, ly] = horiz ? [start - 1, a] : [a, start - 1];
        const [rx, ry] = horiz ? [b, a] : [a, b];
        if (extentAcross(lx, ly, horiz) > thickLimit || extentAcross(rx, ry, horiz) > thickLimit) continue;
        for (let t = start; t < b; t++) open[idx(a, t)] = 1;
      }
    }
  };
  scan(true); scan(false);
  // Judge each whole opening: windows are drawn with thin glass lines inside the gap, doors are empty.
  const seen = new Uint8Array(gw * gh); let doorCount = 0, windowCount = 0;
  for (let i = 0; i < gw * gh; i++) {
    if (!open[i] || seen[i] || grid[i] === T.WALL) continue;
    const cells = [i]; seen[i] = 1; let inked = 0;
    for (let k2 = 0; k2 < cells.length; k2++) {
      const j = cells[k2], x = j % gw; inked += thinCell[j];
      for (const n of [x > 0 ? j-1 : -1, x < gw-1 ? j+1 : -1, j-gw, j+gw])
        if (n >= 0 && n < gw*gh && open[n] && !seen[n] && grid[n] !== T.WALL) { seen[n] = 1; cells.push(n); }
    }
    const type = inked / cells.length > 0.25 ? T.WINDOW : T.DOOR;
    type === T.WINDOW ? windowCount++ : doorCount++;
    for (const j of cells) grid[j] = type;
  }

  // 5. Outside vs inside: flood from the image edge; walls, doors and windows stop it.
  const outside = new Uint8Array(gw * gh), q = [];
  const push = (i) => { if (!outside[i] && grid[i] === T.EMPTY) { outside[i] = 1; q.push(i); } };
  for (let x = 0; x < gw; x++) { push(x); push((gh-1)*gw + x); }
  for (let y = 0; y < gh; y++) { push(y*gw); push(y*gw + gw-1); }
  while (q.length) { const i = q.pop(), x = i % gw;
    if (x > 0) push(i-1); if (x < gw-1) push(i+1); if (i >= gw) push(i-gw); if (i < (gh-1)*gw) push(i+gw); }

  // 6. Rooms = connected inside areas (doors split rooms).
  const room = new Int16Array(gw * gh).fill(-1), rooms = [];
  for (let i = 0; i < gw * gh; i++) {
    if (grid[i] !== T.EMPTY || outside[i] || room[i] !== -1) continue;
    const id = rooms.length, cells = [i]; room[i] = id; let sx = 0, sy = 0;
    for (let k2 = 0; k2 < cells.length; k2++) {
      const j = cells[k2], x = j % gw; sx += x; sy += (j / gw) | 0;
      for (const n of [x > 0 ? j-1 : -1, x < gw-1 ? j+1 : -1, j-gw, j+gw]) {
        if (n < 0 || n >= gw*gh || room[n] !== -1 || grid[n] !== T.EMPTY || outside[n]) continue;
        room[n] = id; cells.push(n);
      }
    }
    const area = cells.length * mpc * mpc;
    if (area < 1.2) { for (const j of cells) room[j] = -2; continue; } // tiny pockets: wall cavities
    rooms.push({ id, cells: cells.length, area, cx: sx / cells.length, cy: sy / cells.length });
  }
  // fix ids after removals
  rooms.forEach((r, n) => { if (r.id !== n) { for (let i = 0; i < gw*gh; i++) if (room[i] === r.id) room[i] = n; r.id = n; } });

  return { gw, gh, cell: c, w, h, grid, room, rooms, outside, mpc, autoMetersPerCell,
           bbox: [bx0, by0, bx1, by1], threshold: th, kernel: k, doorCount, windowCount,
           buildingWidth: (bx1 - bx0 + 1) * mpc, buildingDepth: (by1 - by0 + 1) * mpc };
}

/** Merge same-type cells into rectangles (fewer 3D boxes). */
export function toRects(gw, gh, test) {
  const used = new Uint8Array(gw * gh), rects = [];
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const i = y*gw + x; if (used[i] || !test(i)) continue;
    let x1 = x; while (x1 + 1 < gw && !used[y*gw + x1 + 1] && test(y*gw + x1 + 1)) x1++;
    let y1 = y, ok = true;
    while (ok && y1 + 1 < gh) {
      for (let xx = x; xx <= x1; xx++) if (used[(y1+1)*gw + xx] || !test((y1+1)*gw + xx)) { ok = false; break; }
      if (ok) y1++;
    }
    for (let yy = y; yy <= y1; yy++) for (let xx = x; xx <= x1; xx++) used[yy*gw + xx] = 1;
    rects.push([x, y, x1 + 1, y1 + 1]);
  }
  return rects;
}

/** Draw what was found over the plan (for the "check" step). */
export function drawOverlay(ctx, model, img) {
  const { gw, gh, cell, w, h, grid, room, rooms } = model;
  ctx.canvas.width = w; ctx.canvas.height = h;
  ctx.globalAlpha = 0.35; ctx.drawImage(img, 0, 0, w, h); ctx.globalAlpha = 1;
  const roomCols = ["#39ff1422", "#00e5ff22", "#ffd60022", "#ff3d7f22", "#b388ff22", "#ffffff18"];
  for (let i = 0; i < gw * gh; i++) {
    const x = (i % gw) * cell, y = ((i / gw) | 0) * cell, t = grid[i];
    if (t === T.WALL) ctx.fillStyle = "#39ff14";
    else if (t === T.DOOR) ctx.fillStyle = "#ffb000";
    else if (t === T.WINDOW) ctx.fillStyle = "#00e5ff";
    else if (room[i] >= 0) ctx.fillStyle = roomCols[room[i] % roomCols.length];
    else continue;
    ctx.fillRect(x, y, cell, cell);
  }
  ctx.font = `bold ${Math.round(w / 55)}px "JetBrains Mono", monospace`;
  ctx.textAlign = "center"; ctx.lineWidth = 5; ctx.strokeStyle = "#000"; ctx.fillStyle = "#39ff14";
  rooms.forEach((r, n) => { const t = `ROOM ${n + 1} · ${r.area.toFixed(1)} m²`;
    ctx.strokeText(t, r.cx * cell, r.cy * cell); ctx.fillText(t, r.cx * cell, r.cy * cell); });
}

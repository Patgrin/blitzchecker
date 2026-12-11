// Schneidet Icons aus einem Raster-Bild (transparenter Hintergrund) und speichert sie als WebP.
// Aufruf: node tools/cut-icons.cjs <bild.png> app/icons/ui <name1,name2,…> <spalten> <zeilen> <pixel>
// Jede zusammenhängende Fläche wird per Schwerpunkt ihrer Rasterzelle zugeordnet, Ränder der Nachbarn fallen weg.
const { chromium } = require('playwright-core');
const fs = require('fs');
const [src, outDir, names, cols, rows, size] = [process.argv[2], process.argv[3], process.argv[4].split(','), +process.argv[5], +process.argv[6], +process.argv[7]];
(async () => {
  const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  const p = await b.newPage();
  const data = 'data:image/png;base64,' + fs.readFileSync(src).toString('base64');
  const res = await p.evaluate(async ({ data, names, cols, rows, size }) => {
    const img = new Image(); img.src = data; await img.decode();
    const W = img.naturalWidth, H = img.naturalHeight;
    const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(img, 0, 0);
    const id = x.getImageData(0, 0, W, H), d = id.data;
    // Zusammenhängende Flächen (Alpha > 8) finden und per Schwerpunkt einer Rasterzelle zuordnen
    const lab = new Int32Array(W * H).fill(-1); const comps = [];
    for (let s = 0; s < W * H; s++) {
      if (lab[s] !== -1 || d[s * 4 + 3] <= 8) continue;
      const stack = [s]; lab[s] = comps.length; let n = 0, sx = 0, sy = 0, mx = W, my = H, Mx = 0, My = 0; const px = [];
      while (stack.length) { const q = stack.pop(); const qx = q % W, qy = (q / W) | 0; n++; sx += qx; sy += qy; px.push(q);
        if (qx < mx) mx = qx; if (qx > Mx) Mx = qx; if (qy < my) my = qy; if (qy > My) My = qy;
        for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) { const nx = qx + dx, ny = qy + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue; const t = ny * W + nx; if (lab[t] === -1 && d[t * 4 + 3] > 8) { lab[t] = comps.length; stack.push(t); } } }
      comps.push({ n, cx: sx / n, cy: sy / n, box: [mx, my, Mx, My], px });
    }
    const out = [];
    for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) {
      const i = r * cols + k; if (!names[i]) continue;
      const mine = comps.filter((q) => q.n > 30 && Math.floor(q.cx * cols / W) === k && Math.floor(q.cy * rows / H) === r);
      const keep = new Uint8Array(W * H); for (const q of mine) for (const t of q.px) keep[t] = 1;
      // auch schwache Kantenpixel direkt neben behaltenen Flächen übernehmen
      let mx = W, my = H, Mx = 0, My = 0; for (const q of mine) { mx = Math.min(mx, q.box[0]); my = Math.min(my, q.box[1]); Mx = Math.max(Mx, q.box[2]); My = Math.max(My, q.box[3]); }
      mx = Math.max(0, mx - 2); my = Math.max(0, my - 2); Mx = Math.min(W - 1, Mx + 2); My = Math.min(H - 1, My + 2);
      const w = Mx - mx + 1, h = My - my + 1;
      const t = document.createElement('canvas'); t.width = w; t.height = h; const tx = t.getContext('2d'); const ti = tx.createImageData(w, h);
      for (let y = 0; y < h; y++) for (let xx = 0; xx < w; xx++) {
        const g = (my + y) * W + mx + xx; let ok = keep[g];
        if (!ok && d[g * 4 + 3] > 0) for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1],[1,-1],[-1,1]]) { const nx = mx + xx + dx, ny = my + y + dy; if (nx >= 0 && ny >= 0 && nx < W && ny < H && keep[ny * W + nx]) { ok = 1; break; } }
        if (ok) for (let ch = 0; ch < 4; ch++) ti.data[(y * w + xx) * 4 + ch] = d[g * 4 + ch];
      }
      tx.putImageData(ti, 0, 0);
      const s = Math.max(w, h), pad = Math.round(s * 0.04), S = s + 2 * pad, sc = size / S;
      const o = document.createElement('canvas'); o.width = size; o.height = size; const ox = o.getContext('2d'); ox.imageSmoothingQuality = 'high';
      ox.drawImage(t, 0, 0, w, h, (pad + (s - w) / 2) * sc, (pad + (s - h) / 2) * sc, w * sc, h * sc);
      out.push({ name: names[i], box: [mx, my, w, h, mine.length], webp: o.toDataURL('image/webp', 0.9) });
    }
    return { out };
  }, { data, names, cols, rows, size });
  for (const o of res.out) { fs.writeFileSync(`${outDir}/${o.name}.webp`, Buffer.from(o.webp.split(',')[1], 'base64')); console.log(o.name, o.box.join('x')); }
  await b.close();
})();

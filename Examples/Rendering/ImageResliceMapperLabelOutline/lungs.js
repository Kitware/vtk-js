// Illustrative mask for this example's CT. Find large connected areas of air
// inside each axial slice. Exclude exterior air and fill enclosed holes.
// The three geometric labels in the original example remain a separate preset.
export function extractLungs(hu, labels, [w, h, n]) {
  const size = w * h;
  const seen = new Uint8Array(size);
  const queue = new Int32Array(size);
  const mask = new Uint8Array(size);
  const offsets = [-1, 1, -w, w];
  for (let z = 0; z < n; z++) {
    const origin = z * size;
    seen.fill(0);
    mask.fill(0);
    for (let k = 0; k < size; k++) {
      if (seen[k] || hu[origin + k] >= -370) continue;
      let total = 1,
        sumX = 0,
        exterior = false,
        overlap = 0;
      queue[0] = k;
      seen[k] = 1;
      for (let j = 0; j < total; j++) {
        const i = queue[j],
          x = i % w;
        sumX += x;
        if (z > 0 && labels[origin + i - size]) overlap++;
        if (i < w || i >= size - w || x === 0 || x === w - 1) exterior = true;
        for (const d of offsets) {
          if ((x === 0 && d === -1) || (x === w - 1 && d === 1)) continue;
          const t = i + d;
          if (t >= 0 && t < size && !seen[t] && hu[origin + t] < -370) {
            seen[t] = 1;
            queue[total++] = t;
          }
        }
      }
      // The public CT is cropped. Keep a component touching a frame
      // edge if most of it continues the same region from the last slice.
      if (total < 180 || (exterior && overlap < total * 0.6)) continue;
      const tag = sumX / total > w / 2 ? 1 : 2;
      for (let j = 0; j < total; j++) mask[queue[j]] = tag;
    }
    // Fill only regions with no path back to the outside.
    let total = 0;
    for (let i = 0; i < size; i++) {
      if (
        (i < w || i >= size - w || i % w === 0 || i % w === w - 1) &&
        mask[i] === 0
      ) {
        queue[total++] = i;
        mask[i] = 3;
      }
    }
    for (let j = 0; j < total; j++) {
      for (const d of offsets) {
        const t = queue[j] + d;
        if (mask[t] === 0) {
          mask[t] = 3;
          queue[total++] = t;
        }
      }
    }
    for (let i = 0; i < size; i++) {
      labels[origin + i] =
        mask[i] === 3 ? 0 : mask[i] || labels[origin + i - 1];
    }
  }
}

// A 6 x 6 neighborhood contains the two central samples and two more
// on each side. Compare occupancy of categories, never interpolate their IDs.
// Return false to fall back to the voxel outline for crowded junctions.
bool findLabelBoundary(in float tile[36], vec2 f, float strength,
                       out vec2 labels, out float difference, out vec2 gradient) {
  // Keep the common case free of palette construction and Gaussian weights.
  float lo = tile[0], hi = tile[0];
  for (int i = 1; i < 36; ++i) {
    lo = min(lo, tile[i]);
    hi = max(hi, tile[i]);
  }
  if (lo == hi) {
    labels = vec2(lo);
    difference = 1.0;
    gradient = vec2(0.0);
    return true;
  }

  vec4 tags = vec4(tile[0]);
  int count = 1;
  for (int i = 1; i < 36; ++i) {
    float t = tile[i];
    if (all(notEqual(tags, vec4(t)))) {
      if (count == 4) return false;
      tags[count] = t;
      ++count;
    }
  }

  // Reduce the footprint near one-voxel lines, holes and isolated points.
  // Taper the influence of each thin feature before it leaves the tile.
  float protect = 0.0;
  for (int j = 0; j < 16; ++j) {
    ivec2 offset = ivec2(j % 4, j / 4) - 1;
    int k = 14 + offset.x + 6 * offset.y;
    float a = tile[k];
    if ((a != tile[k-1] && tile[k-1] == tile[k+1]) ||
        (a != tile[k-6] && tile[k-6] == tile[k+6])) {
      protect = max(protect, 1.0 - smoothstep(0.86, 2.0, length(vec2(offset) - f)));
    }
  }

  // Reconstruct continuous per-label occupancy. A compact, separable
  // Gaussian tapers to zero at the window limits to avoid tile seams.
  float sigma = mix(0.30, 1.20, strength);
  sigma = mix(sigma, min(sigma, 0.40), protect);
  float iv = 1.0 / (sigma * sigma);
  vec2 w[6];
  vec2 dw[6];
  for (int i = 0; i < 6; ++i) {
    vec2 d = vec2(float(i - 2)) - f;
    vec2 g = exp(-0.5 * iv * d * d);
    vec2 u = clamp(3.0 - abs(d), 0.0, 1.0);
    w[i] = g * u * u * (3.0 - 2.0 * u);
    dw[i] = w[i] * d * iv + g * sign(d) * 6.0 * u * (1.0 - u);
  }
  vec4 votes = vec4(0.0), gx = vec4(0.0), gy = vec4(0.0);
  for (int y = 0; y < 6; ++y) {
    for (int x = 0; x < 6; ++x) {
      vec4 same = vec4(equal(tags, vec4(tile[x + y * 6])));
      votes += same * (w[x].x * w[y].y);
      gx += same * (dw[x].x * w[y].y);
      gy += same * (w[x].x * dw[y].y);
    }
  }

  int best = 0, next = 1;
  if (votes.y > votes.x) { best = 1; next = 0; }
  for (int i = 2; i < 4; ++i) {
    if (i >= count) break;
    if (votes[i] > votes[best]) { next = best; best = i; }
    else if (votes[i] > votes[next]) { next = i; }
  }

  // The zero crossing of the two largest scores defines the shared edge.
  labels = vec2(tags[best], tags[next]);
  difference = votes[best] - votes[next];
  gradient = vec2(gx[best] - gx[next], gy[best] - gy[next]);
  return true;
}

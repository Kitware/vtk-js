// Reconstruct categorical coverage directly on the current slice. The two
// mappers differ only in how a pair of in-plane offsets addresses a texel.
#ifdef vtkImageLabelOutlineOn
#define vtkLabelSampler highp sampler2D
#else
#define vtkLabelSampler highp sampler3D
#endif

// The radius fits in the six-cell interval at every subvoxel position.
float labelFilterRadius(float strength) {
  return mix(0.40, 2.45, strength);
}

struct LabelPlane {
  ivec3 base;
  ivec3 u;
  ivec3 v;
  ivec3 last;
  vec2 f;
  float radius;
};

float readLabel(vtkLabelSampler labels, LabelPlane plane, int x, int y) {
  ivec3 ijk = clamp(plane.base + x * plane.u + y * plane.v, ivec3(0), plane.last);
#ifdef vtkImageLabelOutlineOn
  return texelFetch(labels, ijk.xy, 0).r;
#else
  return texelFetch(labels, ijk, 0).r;
#endif
}

// Integrate a compact parabolic kernel over voxel cells. Consecutive
// differences of smoothstep sum to one, even between voxel centers.
bool findLabelBoundary(vtkLabelSampler labels, LabelPlane plane,
                       vec2 stepX, vec2 stepY, out vec2 pair, out float coverage) {
  // A uniform 3x3 block around the nearest voxel covers more than
  // half of even the widest kernel. Its label therefore cannot lose.
  ivec2 c = ivec2(floor(plane.f + 0.5));
  float first = readLabel(labels, plane, c.x, c.y);
  vec4 axes = vec4(readLabel(labels, plane, c.x - 1, c.y),
                   readLabel(labels, plane, c.x + 1, c.y),
                   readLabel(labels, plane, c.x, c.y - 1),
                   readLabel(labels, plane, c.x, c.y + 1));
  vec4 corners = vec4(readLabel(labels, plane, c.x - 1, c.y - 1),
                      readLabel(labels, plane, c.x + 1, c.y - 1),
                      readLabel(labels, plane, c.x - 1, c.y + 1),
                      readLabel(labels, plane, c.x + 1, c.y + 1));
  if (all(equal(axes, vec4(first))) && all(equal(corners, vec4(first)))) {
    pair = vec2(first);
    coverage = 1.0;
    return true;
  }

  // Build a palette only near edges. Crowded junctions with more than
  // four distinct labels retain the native outline.
  float tile[36];
  vec4 tags = vec4(first);
  int count = 1;
  for (int i = 0; i < 36; ++i) {
    float t = readLabel(labels, plane, i % 6 - 2, i / 6 - 2);
    tile[i] = t;
    if (all(notEqual(tags, vec4(t)))) {
      if (count == 4) return false;
      tags[count] = t;
      ++count;
    }
  }

  vec2 f = plane.f;

  // Reduce the footprint near one-voxel lines, holes and isolated points.
  // The four nearest cells own this pixel. Taper protection to zero
  // before a cell leaves this group, with full support across its face.
  float protect = 0.0;
  for (int j = 0; j < 4; ++j) {
    ivec2 offset = ivec2(j % 2, j / 2);
    int k = 14 + offset.x + 6 * offset.y; // (2, 2) in the 6x6 tile
    float a = tile[k];
    // A single tip on top of a wide region is a stair step. Preserve
    // isolated points, holes and narrow runs without sharpening those tips.
    bvec4 same = equal(vec4(a), vec4(tile[k-1], tile[k+1], tile[k-6], tile[k+6]));
    bool thinX = !any(same.xy);
    bool thinY = !any(same.zw);
    bvec4 diagonals = equal(vec4(a), vec4(tile[k-7], tile[k-5], tile[k+5], tile[k+7]));
    bool tipX = (same.x && all(diagonals.xz)) || (same.y && all(diagonals.yw));
    bool tipY = (same.z && all(diagonals.xy)) || (same.w && all(diagonals.zw));
    if ((thinX && !tipY) || (thinY && !tipX)) {
      vec2 d = abs(vec2(offset) - f);
      protect = max(protect, 1.0 - smoothstep(0.5, 1.0, max(d.x, d.y)));
    }
  }

  float radius = mix(plane.radius, min(plane.radius, 0.74), protect);
  vec2 w[6], dw[6];
  vec2 previous = vec2(0.0), previousD = vec2(0.0);
  for (int i = 0; i < 6; ++i) {
    vec2 x = clamp((vec2(float(i) - 1.5) - f) * (0.5 / radius) + 0.5, 0.0, 1.0);
    vec2 s = x * x * (3.0 - 2.0 * x);
    vec2 ds = (3.0 / radius) * x * (1.0 - x);
    w[i] = s - previous;
    dw[i] = previousD - ds;
    previous = s;
    previousD = ds;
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

  pair = vec2(tags[best], tags[next]);
  vec2 gradient = vec2(gx[best] - gx[next], gy[best] - gy[next]);
  float aa = 0.68 * length(vec2(dot(gradient, stepX), dot(gradient, stepY)));
  aa = max(aa, 1e-6);
  coverage = smoothstep(-aa, aa, votes[best] - votes[next]);
  return true;
}

// Use coverage for the inside of the stroke as well. The response at a
// straight edge displaced by 'width' is known analytically. This avoids
// extrapolating a local gradient across several voxels of constant label.
float labelStroke(vtkLabelSampler labels, LabelPlane plane, float value,
                  float width, vec2 unit, float pixel) {
  if (width == 0.0) return 0.0;
#ifdef vtkImageLabelOutlineOn
  // Bound the work when a screen pixel spans many voxels. Anchor
  // the coarser sampling grid to the image while panning.
  ivec2 stride = max(ivec2(floor(unit)), ivec2(1));
  plane.u *= stride.x;
  plane.v *= stride.y;
  ivec2 offset = ivec2(mod(vec2(plane.base.xy), vec2(stride)));
  plane.base.xy -= offset;
  plane.f = (plane.f + vec2(offset)) / vec2(stride);
  unit /= vec2(stride);
#endif
  // Keep the inner transition within the kernel even for wide strokes.
  float r = max(width + 0.6, plane.radius / max(unit.x, unit.y));
  vec2 radius = r * unit;
  vec2 aa = vec2(width + 0.68 * pixel, width - 0.68 * pixel);
  vec2 threshold = smoothstep(vec2(-r), vec2(r), -aa);

  // Separable integration. Stop once the uncovered area guarantees a
  // solid stroke. No temporary mask or distance texture is required.
  ivec2 low = ivec2(floor(plane.f - radius + 0.5));
  ivec2 high = ivec2(floor(plane.f + radius + 0.5));
  vec2 inv = 0.5 / radius;
  float closest = 1e10;
  ivec2 cell = ivec2(0);
  float area = 0.0, prevY = 0.0;
  for (int y = low.y; y <= high.y; ++y) {
    float cy = smoothstep(0.0, 1.0, (float(y) + 0.5 - plane.f.y) * inv.y + 0.5);
    float line = 0.0, prevX = 0.0;
    // Process four columns at a time. Taps beyond the last cell
    // have zero weight because the cumulative function saturates.
    for (int x = low.x; x <= high.x; x += 4) {
      vec4 xs = vec4(0.5, 1.5, 2.5, 3.5) + float(x) - plane.f.x;
      vec4 cx = smoothstep(vec4(0.0), vec4(1.0), xs * inv.x + 0.5);
      vec4 taps = vec4(readLabel(labels, plane, x, y), readLabel(labels, plane, x + 1, y),
                       readLabel(labels, plane, x + 2, y), readLabel(labels, plane, x + 3, y));
      bvec4 other = notEqual(taps, vec4(value));
      line += dot(cx - vec4(prevX, cx.xyz), vec4(other));
      // Keep the nearest opposing sample for the isolated-point case.
      if (any(other)) {
        vec4 dx = (xs - 0.5) / unit.x;
        float dy = (float(y) - plane.f.y) / unit.y;
        vec4 d2 = mix(vec4(1e10), dx * dx + dy * dy, other);
        int left = d2.x < d2.y ? 0 : 1;
        int right = d2.z < d2.w ? 2 : 3;
        int i = d2[left] < d2[right] ? left : right;
        if (d2[i] < closest) {
          closest = d2[i];
          cell = ivec2(x + i, y);
        }
      }
      prevX = cx.w;
    }
    area += (cy - prevY) * line;
    if (area >= threshold.y) return 1.0;
    prevY = cy;
  }
  float stroke = smoothstep(threshold.x, threshold.y, area);
  // An isolated voxel has too little area to cross the half-plane
  // threshold. Give it a round rim. Do not use distances to raw voxel
  // corners on continuous boundaries, where they reintroduce steps.
  float margin = 0.68 * pixel;
  float reach = width + 0.5 / max(unit.x, unit.y);
  if (closest < (reach + margin) * (reach + margin)) {
    vec4 neighbors = vec4(readLabel(labels, plane, cell.x - 1, cell.y),
                          readLabel(labels, plane, cell.x + 1, cell.y),
                          readLabel(labels, plane, cell.x, cell.y - 1),
                          readLabel(labels, plane, cell.x, cell.y + 1));
    if (all(equal(neighbors, vec4(value)))) {
      stroke = max(stroke, 1.0 - smoothstep(reach - margin, reach + margin, sqrt(closest)));
    }
  }
  return stroke;
}
#undef vtkLabelSampler

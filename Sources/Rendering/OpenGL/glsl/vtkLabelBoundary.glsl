// Reconstruct categorical coverage directly on the current slice. The two
// mappers differ only in how a pair of in-plane offsets addresses a texel.
#ifdef vtkImageLabelOutlineOn
#define vtkLabelSampler highp sampler2D
#else
#define vtkLabelSampler highp sampler3D
#endif

// The radius fits in the six-cell interval at every subvoxel position.
// The mapper supplies voxels per stroke unit on each in-plane axis.
// One physical radius therefore spans fewer cells on the coarser axis.
vec2 labelFilterRadius(float strength, vec2 unit) {
  return mix(0.40, 2.45, strength) * unit / max(unit.x, unit.y);
}

struct LabelPlane {
  ivec3 base;
  ivec3 u;
  ivec3 v;
  ivec3 last;
  vec2 f;
  vec2 radius;
};

float readLabel(vtkLabelSampler labels, LabelPlane plane, int x, int y) {
  ivec3 ijk = clamp(plane.base + x * plane.u + y * plane.v, ivec3(0), plane.last);
#ifdef vtkImageLabelOutlineOn
  return texelFetch(labels, ijk.xy, 0).r;
#else
  return texelFetch(labels, ijk, 0).r;
#endif
}

struct LabelBoundary {
  vec2 pair;
  float coverage;
  // Fraction covered by other labels, or -1 for the uniform 3x3 shortcut.
  float area;
  vec2 radius;
  vec2 normal;
};

// A uniform 3x3 block always decides the winner, but at low zoom another
// label can contribute to antialiasing. Bound both the winning margin
// and the screen gradient before skipping the rest of the filter.
bool solidLabel(vec2 radius, vec2 dx, vec2 dy) {
  if (max(radius.x, radius.y) <= 1.0) return true;
  vec2 mass = smoothstep(-radius, radius, vec2(1.0))
            - smoothstep(-radius, radius, vec2(-2.0));
  vec2 slope = 1.5 / radius;
  float aa = 0.68 * length(vec2(dot(slope, abs(dx)), dot(slope, abs(dy))));
  return 2.0 * mass.x * mass.y - 1.0 >= aa;
}

// Integrate the compact parabolic kernel over whole voxel cells. The
// weights in each direction sum to one at every subvoxel position.
void labelWeights(vec2 f, vec2 radius, out vec2 w[6], out vec2 dw[6]) {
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
}

// A single tip on a wide base is a stair step, not a thin run. Use
// the same test for coverage and for the opposite side of a stroke.
bool thinLabelCell(bvec4 same, bvec4 diagonals) {
  bool tipX = (same.x && all(diagonals.xz)) || (same.y && all(diagonals.yw));
  bool tipY = (same.z && all(diagonals.xy)) || (same.w && all(diagonals.zw));
  return (!any(same.xy) && !tipY) || (!any(same.zw) && !tipX);
}

bool findLabelBoundary(vtkLabelSampler labels, LabelPlane plane,
                       vec2 stepX, vec2 stepY, out LabelBoundary edge) {
  vec2 f = plane.f;
  ivec2 c = ivec2(floor(f + 0.5));
  float first = readLabel(labels, plane, c.x, c.y);
  // Each row also carries its adjacent middle-row sample in w.
  vec4 row0 = vec4(readLabel(labels, plane, c.x - 1, c.y - 1), readLabel(labels, plane, c.x, c.y - 1),
                     readLabel(labels, plane, c.x + 1, c.y - 1), readLabel(labels, plane, c.x - 1, c.y));
  vec4 row2 = vec4(readLabel(labels, plane, c.x - 1, c.y + 1), readLabel(labels, plane, c.x, c.y + 1),
                     readLabel(labels, plane, c.x + 1, c.y + 1), readLabel(labels, plane, c.x + 1, c.y));
  bool uniformBlock = all(equal(row0, vec4(first))) && all(equal(row2, vec4(first)));
  if (uniformBlock && solidLabel(plane.radius, stepX, stepY)) {
    edge = LabelBoundary(vec2(first), 1.0, -1.0, plane.radius, vec2(0.0));
    return true;
  }
  // Complete the 4x4 core with seven additional reads.
  float tile[16];
  int center = 5 + c.x + 4 * c.y;
  tile[center] = first;
  tile[center - 1] = row0.w;
  tile[center + 1] = row2.w;
  for (int j = 0; j < 3; ++j) {
    tile[center + j - 5] = row0[j];
    tile[center + j + 3] = row2[j];
  }
  ivec2 corner = 3 * (ivec2(1) - c);
  for (int i = 0; i < 4; ++i) {
    tile[4 * corner.y + i] = readLabel(labels, plane, i - 1, corner.y - 1);
    if (i != corner.y) {
      tile[4 * i + corner.x] = readLabel(labels, plane, corner.x - 1, i - 1);
    }
  }

  // Reduce the footprint near one-voxel lines, holes and isolated points.
  // The four nearest cells own this pixel. Taper protection to zero
  // before a cell leaves this group, with full support across its face.
  float protect = 0.0;
  for (int j = 0; j < 4; ++j) {
    ivec2 offset = ivec2(j % 2, j / 2);
    int k = 5 + offset.x + 4 * offset.y;
    float a = tile[k];
    bvec4 same = equal(vec4(a), vec4(tile[k - 1], tile[k + 1], tile[k - 4], tile[k + 4]));
    bvec4 diagonals = equal(vec4(a), vec4(tile[k - 5], tile[k - 3], tile[k + 3], tile[k + 5]));
    if (thinLabelCell(same, diagonals)) {
      vec2 d = abs(vec2(offset) - f);
      protect = max(protect, 1.0 - smoothstep(0.5, 1.0, max(d.x, d.y)));
    }
  }

  // Scale both axes together. A protected filter spans just over one
  // cell in the fine direction and keeps the original physical aspect.
  float maxRadius = max(plane.radius.x, plane.radius.y);
  vec2 radius = plane.radius * mix(1.0, min(1.0, 0.56 / maxRadius), protect);
  vec2 w[6], dw[6];
  labelWeights(f, radius, w, dw);
  vec4 tags = vec4(first);
  int count = 1;
  vec4 votes = vec4(0.0), gx = vec4(0.0), gy = vec4(0.0);
  // Ignore zero-weight samples. Only a fifth contributing label
  // requires the native fallback at a crowded junction.
  for (int y = 0; y < 6; ++y) {
    if (w[y].y == 0.0) continue;
    for (int x = 0; x < 6; ++x) {
      if (w[x].x == 0.0) continue;
      float t = x > 0 && x < 5 && y > 0 && y < 5
        ? tile[x - 1 + 4 * (y - 1)] : readLabel(labels, plane, x - 2, y - 2);
      if (all(notEqual(tags, vec4(t)))) {
        if (count == 4) return false;
        tags[count] = t;
        ++count;
      }
      // Unused slots still contain the first ID. Leave their votes at
      // zero until another ID claims them.
      vec4 same = vec4(equal(tags, vec4(t))) *
                  vec4(lessThan(ivec4(0, 1, 2, 3), ivec4(count)));
      votes += same * (w[x].x * w[y].y);
      gx += same * (dw[x].x * w[y].y);
      gy += same * (w[x].x * dw[y].y);
    }
  }
  if (count == 1) {
    edge = LabelBoundary(vec2(first), 1.0, 0.0, radius, vec2(0.0));
    return true;
  }
  int best = 0, next = 1;
  if (votes.y > votes.x) { best = 1; next = 0; }
  for (int i = 2; i < 4; ++i) {
    if (i >= count) break;
    if (votes[i] > votes[best]) { next = best; best = i; }
    else if (votes[i] > votes[next]) { next = i; }
  }

  vec2 gradient = vec2(gx[best] - gx[next], gy[best] - gy[next]);
  float aa = max(1e-6, 0.68 * length(vec2(dot(gradient, stepX), dot(gradient, stepY))));
  float coverage = smoothstep(-aa, aa, votes[best] - votes[next]);
  edge = LabelBoundary(vec2(tags[best], tags[next]), coverage, 1.0 - votes[best], radius, -gradient);
  return true;
}

// Return the coverage of one ID and its gradient in voxel coordinates.
float labelVote(vtkLabelSampler labels, LabelPlane plane, vec2 probe,
                vec2 radius, float value, out vec2 gradient) {
  ivec2 base = ivec2(floor(probe));
  vec2 f = fract(probe);
  vec2 w[6], dw[6];
  labelWeights(f, radius, w, dw);
  float vote = 0.0;
  gradient = vec2(0.0);
  for (int y = 0; y < 6; ++y) {
    if (w[y].y == 0.0) continue;
    float row = 0.0;
    float dx = 0.0;
    for (int x = 0; x < 6; ++x) {
      if (w[x].x == 0.0) continue;
      if (readLabel(labels, plane, base.x + x - 2, base.y + y - 2) == value) {
        row += w[x].x;
        dx += dw[x].x;
      }
    }
    vote += row * w[y].y;
    gradient += vec2(dx * w[y].y, row * dw[y].y);
  }
  return vote;
}

// Probe the reconstructed contour at one possible nearest edge.
float probeLabelStroke(vtkLabelSampler labels, LabelPlane plane, vec2 radius,
                       float value, vec2 probe, vec2 unit, float margin) {
  vec2 gradient;
  float vote = labelVote(labels, plane, probe, radius, value, gradient);
  float aa = max(1e-6, margin * length(gradient * unit));
  return 1.0 - smoothstep(0.5 - aa, 0.5 + aa, vote);
}

#ifdef vtkImageLabelOutlineOn
// A wide screen-space stroke can cover thousands of source cells when
// zoomed out. Sample the footprint on a grid and trace its two center
// lines more densely to catch one-cell gaps between grid samples.
// All three grids include the nearest source cell.
float minifiedLabelStroke(vtkLabelSampler labels, LabelPlane plane, float value,
                          float width, vec2 unit, float margin, ivec2 low, ivec2 high) {
  ivec2 span = high - low + 1;
  ivec2 center = clamp(ivec2(floor(plane.f + 0.5)), low, high);
  float best = (width + margin) * (width + margin);
  float solid = width - margin;
  for (int i = 0; i < 3; ++i) {
    // At most 256 + 256 + 22 * 22 = 996 reads.
    ivec2 count = i == 0 ? ivec2(256, 1) : i == 1 ? ivec2(1, 256) : ivec2(22);
    ivec2 stride = (span + count - 1) / count;
    ivec2 start = center - ((center - low) / stride) * stride;
    for (int y = start.y; y <= high.y; y += stride.y) {
      for (int x = start.x; x <= high.x; x += stride.x) {
        if (readLabel(labels, plane, x, y) == value) continue;
        vec2 d = max(abs(vec2(x, y) - plane.f) - 0.5, 0.0) / unit;
        best = min(best, dot(d, d));
        if (best <= solid * solid) return 1.0;
      }
    }
  }
  return 1.0 - smoothstep(width - margin, width + margin, sqrt(best));
}
#endif

// Test the same reconstructed contour at the requested inward offset.
// A local vote can saturate far from a boundary. Only search for a
// direction if the pixel is outside the small filter's useful range.
float labelStroke(vtkLabelSampler labels, LabelPlane plane, LabelBoundary edge,
                  float value, float width, vec2 unit, float pixel) {
  if (width <= 0.0) return 0.0;
  float margin = 0.68 * pixel;
  float spacing = 1.0 / max(unit.x, unit.y);
  float support = max(edge.radius.x, edge.radius.y) * spacing;
  // The nearest different cell outside a uniform 3x3 is at least a
  // voxel away. Skip a second search if the entire filter fits inside.
  if (edge.area < 0.0 && width + margin + support <= spacing) return 0.0;
  // For narrow, well-resolved strokes the outer filter already spans
  // both edges. Its half-plane response gives the inside transition.
  if (edge.area > 0.0 && width + margin <= 0.5 * spacing && support > spacing) {
    vec2 t = smoothstep(vec2(-support), vec2(support), -width + vec2(-margin, margin));
    return smoothstep(t.x, t.y, edge.area);
  }

  vec2 nearest = vec2(0.0);
  vec2 dir = edge.normal * unit;
  if (edge.area <= 0.0 || width + margin > 0.5 * spacing || dot(dir, dir) < 1e-10) {
    // Integrate directions towards different cells in a disc. Include
    // one extra sample to estimate the direction at the inner edge.
    float r = width + min(margin, width) + spacing;
    vec2 radius = r * unit;
    ivec2 low = ivec2(floor(plane.f - radius + 0.5));
    ivec2 high = ivec2(floor(plane.f + radius + 0.5));
#ifdef vtkImageLabelOutlineOn
    // Clip to the image before budgeting four fetches per inner loop.
    low = max(low, -plane.base.xy);
    high = min(high, plane.last.xy - plane.base.xy);
    ivec2 span = high - low + 1;
    // Budget at most 1024 search reads per minified fragment.
    if (spacing < 1.0 && ((span.x + 3) / 4) * span.y > 256) {
      return minifiedLabelStroke(labels, plane, value, width, unit, margin, low, high);
    }
#endif
    // A thick voxel spans many stroke units. Slide along its long axis
    // while leaving room for the filter at the end of a run. A negative
    // limit lets the projection reach the next cell if the run continues.
    float inset = max(support, spacing) - 0.5 * spacing;
    vec2 limit = max(vec2(-0.5), 0.5 - inset * unit);
    vec2 interior = max(limit, 0.0);
    float solid = max(0.0, width - margin);
    float best = r * r;
    ivec2 cell = ivec2(0);
    dir = vec2(0.0);
    for (int y = low.y; y <= high.y; ++y) {
      float dy = float(y) - plane.f.y;
      dy = (dy - clamp(dy, -0.5, 0.5)) / unit.y;
      // Skip the corners of the box. Four adjacent fetches share one
      // vertical distance and the same in-plane basis.
      int reach = int(ceil(unit.x * sqrt(max(0.0, r * r - dy * dy)) + 0.5));
      for (int x = max(low.x, -reach); x <= min(high.x, reach + 1); x += 4) {
        vec4 samples = vec4(readLabel(labels, plane, x, y), readLabel(labels, plane, x + 1, y),
                            readLabel(labels, plane, x + 2, y), readLabel(labels, plane, x + 3, y));
        bvec4 other = notEqual(samples, vec4(value));
        if (!any(other)) continue;
        vec4 dx = float(x) + vec4(0., 1., 2., 3.) - plane.f.x;
        dx = (dx - clamp(dx, -0.5, 0.5)) / unit.x;
        vec4 d2 = mix(vec4(r * r), dx * dx + dy * dy, other);
        int a = d2.x < d2.y ? 0 : 1;
        int b = d2.z < d2.w ? 2 : 3;
        int index = d2[a] < d2[b] ? a : b;
        if (d2[index] < best) {
          cell = ivec2(x + index, y);
          best = d2[index];
          vec2 q = clamp(plane.f, vec2(cell) - interior, vec2(cell) + interior);
          vec2 d = (q - plane.f) / unit;
          if (dot(d, d) < solid * solid) {
            // A cell alone holds a majority for kernels this small.
            if (support <= 0.9 * spacing) return 1.0;
            vec2 gradient;
            float vote = labelVote(labels, plane, q, edge.radius, value, gradient);
            if (vote < 0.5) return 1.0;
          }
        }
        vec4 weights = max(vec4(0.0), 1.0 - d2 / (r * r));
        dir += vec2(dot(weights, dx), dot(weights, vec4(dy)));
      }
    }
    if (best >= r * r) return 0.0;
    ivec2 c = cell;
    vec2 shift = vec2(c) - plane.f;
    vec4 adjacent = vec4(readLabel(labels, plane, c.x - 1, c.y),
                         readLabel(labels, plane, c.x + 1, c.y),
                         readLabel(labels, plane, c.x, c.y - 1),
                         readLabel(labels, plane, c.x, c.y + 1));
    bvec4 same = equal(adjacent, vec4(value));
    // A narrow run has a protected center line. For wider runs a
    // strong filter can leave only the region between two cells.
    bvec2 isolated = bvec2(all(same.xy), all(same.zw));
    bool thin = false;
    if (any(isolated)) {
      vec4 corners = vec4(readLabel(labels, plane, c.x - 1, c.y - 1),
                          readLabel(labels, plane, c.x + 1, c.y - 1),
                          readLabel(labels, plane, c.x - 1, c.y + 1),
                          readLabel(labels, plane, c.x + 1, c.y + 1));
      thin = thinLabelCell(not(same), notEqual(corners, vec4(value)));
    }
    vec2 stop = thin ? 0.5 * (1.0 - spacing * unit) : mix(limit, interior, isolated);
    vec2 bound = clamp(shift, mix(vec2(-0.5), -stop, same.yw), mix(vec2(0.5), stop, same.xz));
    nearest = (shift - bound) / unit;
    if (thin) {
      return 1.0 - smoothstep(width - margin, width + margin, length(nearest) - 0.5 * spacing);
    }
    // A uniform 3x3 decides the fill but a wider filter can still
    // contribute to the normal. Recover it only near the inner edge,
    // so that crossing a tile boundary cannot change the direction.
    vec2 normal = edge.normal;
    if (width <= support && edge.area < 0.0) {
      vec2 gradient;
      labelVote(labels, plane, plane.f, edge.radius, value, gradient);
      normal = -gradient;
    }
    if (width <= support && length(normal) > 1e-5) {
      dir = normal * unit;
    } else if (dot(dir, dir) < 1e-10 || dot(dir, nearest) < 0.0) {
      // At a concave tip the nearest cell can be almost tangential.
      // Prefer the integrated normal unless it cancels or points away.
      dir = nearest;
    }
  }
  // The normal and closest direction both vanish at the symmetry
  // center of a closed hole. There is no contour to stroke there.
  if (dot(dir, dir) < 1e-10) return 0.0;
  vec2 probe = plane.f + normalize(dir) * unit * width;
  float stroke = probeLabelStroke(labels, plane, edge.radius, value, probe, unit, margin);

  // At a convex corner the average direction points between the two
  // walls. Probe the nearer wall only if it can add coverage.
  if (stroke >= 1.0 || dot(nearest, nearest) < 1e-10) return stroke;
  // Stop inside the opposing run instead of crossing its far side.
  vec2 other = plane.f + normalize(nearest) * unit * min(width, length(nearest));
  if (all(equal(other, probe))) return stroke;
  return max(stroke, probeLabelStroke(labels, plane, edge.radius, value, other, unit, margin));
}
#undef vtkLabelSampler

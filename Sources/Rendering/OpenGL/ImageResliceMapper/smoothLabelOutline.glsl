// Optional planar reslice path. One scalar texture contains integer labels.
// 'info' packs label scale, offset, lookup row and component weight.
// 'transfer' packs the color and opacity scales and shifts.
vec4 resliceLabelInk(float sampleValue, float distancePx, float unitPx, float row,
                     vec4 info, vec4 transfer) {
  float id = round(sampleValue * info.x + info.y);
  if (id < 0.5) return vec4(0.0);
  vec2 key = vec2((id - 0.5) / labelOutlineTextureWidth, row);
  float width = round(texture2D(labelOutlineThicknessTexture, key).r * 255.0) * unitPx;
  float edge = texture2D(labelOutlineOpacityTexture, key).r;
  vec2 pos = sampleValue * transfer.xz + transfer.yw;
  vec3 rgb = texture2D(colorTexture1, vec2(pos.x, info.z)).rgb;
  float fill = info.w * texture2D(pwfTexture1, vec2(pos.y, info.z)).r * opacity;
  float a = width > 0.0 ? mix(edge, fill, smoothstep(width-0.6, width+0.6, distancePx)) : fill;
  return vec4(rgb * a, a);
}

bool compositeSmoothLabel(highp sampler3D labels, vec3 tc, vec3 tcDx, vec3 tcDy,
                          vec3 basis, float strength, float row,
                          vec4 info, vec4 transfer, inout vec4 composite) {
  ivec3 dims = textureSize(labels, 0);
  vec3 dx = tcDx * vec3(dims);
  vec3 dy = tcDy * vec3(dims);
  // Only use a true label-grid plane. Oblique cuts retain native sampling.
  vec3 n = abs(normalize(cross(dx,dy)));
  int axis = n.x > 0.99999 ? 0 : (n.y > 0.99999 ? 1 : (n.z > 0.99999 ? 2 : -1));
  if (axis < 0) return false;
  if (any(lessThan(tc, vec3(0.0))) || any(greaterThan(tc, vec3(1.0)))) return true;
  int a = (axis + 1) % 3;
  int b = (axis + 2) % 3;
  ivec3 u = ivec3(0), v = ivec3(0);
  u[a] = 1; v[b] = 1;
  vec3 p = tc * vec3(dims) - 0.5;
  ivec3 base = ivec3(floor(p));
  base[axis] = int(floor(p[axis] + 0.5));
  vec2 f = fract(vec2(p[a],p[b]));
  vec2 stepX = vec2(dx[a],dx[b]);
  vec2 stepY = vec2(dy[a],dy[b]);

  float tile[36];
  for (int i = 0; i < 36; ++i) {
    ivec3 offset = u * (i % 6 - 2) + v * (i / 6 - 2);
    ivec3 at = base + offset;
    tile[i] = texelFetch(labels, clamp(at, ivec3(0), dims - 1), 0).r;
  }
  vec2 labelsAtEdge, grad;
  float difference;
  if (!findLabelBoundary(tile, f, strength, labelsAtEdge, difference, grad)) {
    return false;
  }

  vec4 ink;
  if (labelsAtEdge.x == labelsAtEdge.y) {
    ink = resliceLabelInk(labelsAtEdge.x, 1e5, 1.0, row, info, transfer);
  } else {
    float slope = length(vec2(dot(grad, stepX), dot(grad, stepY)));
    float dist = difference / max(slope, 1e-7);
    // As in the native reslice shader, thickness is expressed in units
    // of the smallest label spacing. Use screen pixels for antialiasing.
    vec3 unitStep = basis * vec3(dims);
    float unitPx = length(grad * vec2(unitStep[a],unitStep[b])) / max(slope, 1e-7);
    float coverage = smoothstep(-0.68, 0.68, dist);
    ink = mix(resliceLabelInk(labelsAtEdge.y, 0.0, unitPx, row, info, transfer),
              resliceLabelInk(labelsAtEdge.x, dist, unitPx, row, info, transfer), coverage);
  }
  composite.rgb = composite.rgb * (1.0 - ink.a) + ink.rgb;
  composite.a = max(composite.a, ink.a);
  return true;
}

// Optional planar reslice path. One scalar texture contains integer labels.
// 'info' packs label scale, offset, lookup row and component weight.
// 'transfer' packs the color and opacity scales and shifts.
vec4 resliceLabelInk(highp sampler3D labels, LabelPlane plane, float sampleValue,
                     vec2 unit, float pixel, float row, bool second,
                     vec4 info, vec4 transfer) {
  float id = round(sampleValue * info.x + info.y);
  if (id < 0.5) return vec4(0.0);
  vec2 key = vec2((id - 0.5) / labelOutlineTextureWidth, row);
  float width = round(texture2D(labelOutlineThicknessTexture, key).r * 255.0);
  float edge = texture2D(labelOutlineOpacityTexture, key).r;
  vec2 pos = sampleValue * transfer.xz + transfer.yw;
  vec3 rgb = texture2D(colorTexture1, vec2(pos.x, info.z)).rgb;
  float fill = info.w * texture2D(pwfTexture1, vec2(pos.y, info.z)).r * opacity;
  // The second label only contributes at the shared boundary.
  float stroke = second ? step(0.5, width)
                        : labelStroke(labels, plane, sampleValue, width, unit, pixel);
  float a = mix(fill, edge, stroke);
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

  LabelPlane plane = LabelPlane(base, u, v, dims - 1, f, labelFilterRadius(strength));
  vec2 pair;
  float coverage;
  if (!findLabelBoundary(labels, plane, stepX, stepY, pair, coverage)) return false;

  // Width is in units of the smallest label spacing.
  vec3 unitStep = basis * vec3(dims);
  vec2 unit = vec2(unitStep[a], unitStep[b]);
  float pixel = max(length(stepX / unit), length(stepY / unit));
  vec4 ink = resliceLabelInk(labels, plane, pair.x, unit, pixel, row, false, info, transfer);
  if (coverage < 1.0) {
    vec4 other = resliceLabelInk(labels, plane, pair.y, unit, pixel, row, true, info, transfer);
    ink = mix(other, ink, coverage);
  }
  composite.rgb = composite.rgb * (1.0 - ink.a) + ink.rgb;
  composite.a = max(composite.a, ink.a);
  return true;
}

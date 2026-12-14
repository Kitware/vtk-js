// Optional WebGL2 path for scalar label images. No resampled label texture.
#define vtkSmoothLabelOutlineOn
uniform float labelOutlineSmoothing;

// Keep independent transfer functions, fill alpha, outline width and opacity.
// Return premultiplied RGB while combining coverage at a shared boundary.
vec4 labelInk(LabelPlane plane, float sampleValue, vec2 unit, bool second) {
  float id = round(sampleValue * labelScale + labelShift);
  if (id < 0.5) return vec4(0.0);
  vec2 lookup = vec2((id - 0.5) / labelOutlineTextureWidth, 0.5);
  float width = round(255.0 * texture2D(labelOutlineTexture1, lookup).r);
  float edge = texture2D(labelOutlineOpacityTexture1, lookup).r;
  float fill = texture2D(pwfTexture1, vec2(sampleValue * pwfscale0 + pwfshift0, 0.5)).r * opacity;
  vec3 rgb = texture2D(colorTexture1, vec2(sampleValue * cscale0 + cshift0, 0.5)).rgb;
  // The second label only contributes at the shared boundary.
  float stroke = second ? step(0.5, width)
                        : labelStroke(texture1, plane, sampleValue, width, unit, 1.0);
  float a = mix(fill, edge, stroke);
  return vec4(rgb * a, a);
}

bool smoothLabelBoundary(vec2 uv, out vec4 color) {
  ivec2 dims = textureSize(texture1, 0);
  vec2 p = uv * vec2(dims) - 0.5;
  // Explicit neighboring pixel positions remain valid even where adjacent
  // fragments take different palette / interior paths on tiled GPUs.
  vec2 x1 = getSliceCoords(fragCoordToIndexSpace(gl_FragCoord + vec4(1.,0.,0.,0.)), sliceAxis);
  vec2 y1 = getSliceCoords(fragCoordToIndexSpace(gl_FragCoord + vec4(0.,1.,0.,0.)), sliceAxis);
  vec2 stepX = (x1 - uv) * vec2(dims);
  vec2 stepY = (y1 - uv) * vec2(dims);
  ivec2 base = ivec2(floor(p));
  vec2 f = fract(p);

  LabelPlane plane = LabelPlane(ivec3(base, 0), ivec3(1, 0, 0), ivec3(0, 1, 0),
                                ivec3(dims - 1, 0), f, labelFilterRadius(labelOutlineSmoothing));
  vec2 pair;
  float coverage;
  if (!findLabelBoundary(texture1, plane, stepX, stepY, pair, coverage)) return false;

  // Width is in screen pixels. Convert to a footprint in label coordinates.
  vec2 unit = max(sqrt(stepX * stepX + stepY * stepY), vec2(1e-6));
  vec4 ink = labelInk(plane, pair.x, unit, false);
  if (coverage < 1.0) {
    ink = mix(labelInk(plane, pair.y, unit, true), ink, coverage);
  }
  color = vec4(ink.rgb / max(ink.a, 1e-6), ink.a);
  return true;
}

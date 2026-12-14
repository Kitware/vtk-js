// Optional WebGL2 path for scalar label images. No resampled label texture.
#define vtkSmoothLabelOutlineOn
uniform float labelOutlineSmoothing;

// Keep independent transfer functions, fill alpha, outline width and opacity.
// Return premultiplied RGB while combining coverage at a shared boundary.
vec4 labelInk(float sampleValue, float insidePixels) {
  float id = round(sampleValue * labelScale + labelShift);
  if (id < 0.5) return vec4(0.0);
  vec2 lookup = vec2((id - 0.5) / labelOutlineTextureWidth, 0.5);
  float width = round(255.0 * texture2D(labelOutlineTexture1, lookup).r);
  float edge = texture2D(labelOutlineOpacityTexture1, lookup).r;
  float fill = texture2D(pwfTexture1, vec2(sampleValue * pwfscale0 + pwfshift0, 0.5)).r * opacity;
  vec3 rgb = texture2D(colorTexture1, vec2(sampleValue * cscale0 + cshift0, 0.5)).rgb;
  float a = width > 0.0 ? mix(edge, fill, smoothstep(width - 0.6, width + 0.6, insidePixels)) : fill;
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

  float tile[36];
  for (int i = 0; i < 36; ++i) {
    ivec2 d = ivec2(i % 6, i / 6) - 2;
    tile[i] = texelFetch(texture1, clamp(base + d, ivec2(0), dims - 1), 0).r;
  }
  vec2 labelsAtEdge, grad;
  float difference;
  if (!findLabelBoundary(tile, f, labelOutlineSmoothing, labelsAtEdge, difference, grad)) {
    return false;
  }

  vec4 ink;
  if (labelsAtEdge.x == labelsAtEdge.y) {
    ink = labelInk(labelsAtEdge.x, 1e5);
  } else {
    float slope = length(vec2(dot(grad, stepX), dot(grad, stepY)));
    float dist = difference / max(slope, 1e-7);
    float coverage = smoothstep(-0.68, 0.68, dist);
    ink = mix(labelInk(labelsAtEdge.y, 0.0), labelInk(labelsAtEdge.x, dist), coverage);
  }
  color = vec4(ink.rgb / max(ink.a, 1e-6), ink.a);
  return true;
}

import vtkWebGPUTypes from 'vtk.js/Sources/Rendering/WebGPU/Types';

/**
 * The WGSL texture coordinate with which the vertex shader samples the
 * displacement texture, or undefined when the mesh is not displaced.
 *
 * The decision follows the view the mapper bound, as the fragment texture
 * sampling does, so the shader always matches the bindings. The vertex shader
 * displaces only through a 2D texture, and needs normals to move the vertices
 * along.
 */
export function getDisplacementTCoord(textureViews, vertexInput) {
  if (
    !vertexInput.hasAttribute('tcoord') ||
    !vertexInput.hasAttribute('normalMC')
  ) {
    return undefined;
  }
  const components = vtkWebGPUTypes.getNumberOfComponentsFromBufferFormat(
    vertexInput.getBuffer('tcoord').getArrayInformation()[0].format
  );
  const dimension = findTextureView(
    textureViews,
    'DisplacementTexture'
  )?.getDimension?.();
  if (dimension !== '2d' || getTCoordDimension(components) !== dimension) {
    return undefined;
  }
  return components === 1 ? 'vec2<f32>(tcoord, 0.0)' : 'tcoord';
}

export function getMaterialFeatureFlags(property) {
  const sheenColor = property.getSheenColorFactor?.() ?? [0, 0, 0];
  const specularColor = property.getSpecularColorFactor?.() ?? [1, 1, 1];
  const hasClearCoat = (property.getCoatStrength?.() ?? 0) > 0;

  return {
    hasAnisotropy: (property.getAnisotropy?.() ?? 0) !== 0,
    hasClearCoat,
    hasCoatNormalTexture: hasClearCoat && property.getCoatNormalTexture?.(),
    hasDiffuseTransmission:
      (property.getDiffuseTransmissionFactor?.() ?? 0) > 0,
    hasDispersion: (property.getDispersion?.() ?? 0) > 0,
    hasIridescence: (property.getIridescenceFactor?.() ?? 0) > 0,
    hasKHRSpecular:
      (property.getSpecularFactor?.() ?? 1) !== 1 ||
      specularColor.some((value) => value !== 1) ||
      !!property.getSpecularTexture?.()?.getImageLoaded?.() ||
      !!property.getSpecularColorTexture?.()?.getImageLoaded?.(),
    hasSheen:
      (property.getSheenRoughnessFactor?.() ?? 0) > 0 ||
      sheenColor.some((value) => value > 0),
    hasTransmission: (property.getTransmissionFactor?.() ?? 0) > 0,
    hasVolume: (property.getThicknessFactor?.() ?? 0) > 0,
  };
}

/**
 * Build the UV expression for a given texture transform key.
 * When a transform is present, references UBO uniforms so that
 * animated transforms don't trigger pipeline rebuilds.
 */
export function getUV(transformKey, transforms, hasTcoord1) {
  const t = transforms[transformKey];
  const uvSet =
    t?.texCoord === 1 && hasTcoord1 ? 'input.tcoord1VS' : 'input.tcoordVS';
  if (t && (t.rotation != null || t.scale || t.offset)) {
    const rs = `mapperUBO.UVT_${transformKey}_RS`;
    const off = `mapperUBO.UVT_${transformKey}_Off`;
    return `vec2<f32>(${uvSet}.x * ${rs}.x + ${uvSet}.y * ${rs}.z + ${off}.x, ${uvSet}.x * ${rs}.y + ${uvSet}.y * ${rs}.w + ${off}.y)`;
  }
  return uvSet;
}

/**
 * The view the mapper bound for the texture with the given label, or
 * undefined when it bound none.
 */
export function findTextureView(textureViews, label) {
  return textureViews.find((view) => view.getLabel?.() === label);
}

/**
 * The view dimension that texture coordinates with the given number of
 * components sample. One or two components sample a 2D texture, also one with
 * one row, one column or one texel; one component samples its first row.
 * Three components sample a volume. Four components give undefined, as they
 * sample no view.
 */
export function getTCoordDimension(components) {
  return { 1: '2d', 2: '2d', 3: '3d' }[components];
}

export default {
  getMaterialFeatureFlags,
  getUV,
};

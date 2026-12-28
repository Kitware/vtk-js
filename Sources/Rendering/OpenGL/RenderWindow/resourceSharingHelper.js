import vtkOpenGLTexture from 'vtk.js/Sources/Rendering/OpenGL/Texture';
import supportsNorm16Linear from 'vtk.js/Sources/Rendering/OpenGL/Texture/supportsNorm16Linear';

// See typescript header for documentation

export function getTransferFunctionsHash(
  transferFunctions,
  useIndependentComponents,
  numberOfComponents
) {
  return transferFunctions.length > 0
    ? `${transferFunctions
        .map((tf) => tf?.getMTime() ?? 'x')
        .join('/')}-${useIndependentComponents}-${numberOfComponents}`
    : '0';
}

export function getImageDataHash(image, scalars) {
  // Don't use the image data, as the scalars will define the texture
  // If using the image data in the hash, it will cause issues when two image data
  // using the same scalars are in the same mapper (for example the VolumeMapper)
  return `${scalars.getMTime()}`;
}

// Data type of the scalars that each texture holds. A texture registered by
// other code has none until updateScalarTexture first returns it.
const scalarTypes = new WeakMap();
// Textures made here. Those of applications are drawn as they are.
const ownTextures = new WeakSet();

// Half float stores integers up to 2048 exactly. A caller that prefers size
// takes any value it does not clamp by more than its spacing: 65535 becomes
// 65504, where the spacing is 32.
function outgrowsHalfFloat(scalars, preferSizeOverAccuracy) {
  const limit = preferSizeOverAccuracy ? 65535 : 2048;
  // The last range of several components is that of their magnitude.
  return scalars
    .getRanges()
    .slice(0, scalars.getNumberOfComponents())
    .some(({ min, max }) => min < -limit || max > limit);
}

function createScalarTexture(openGLRenderWindow, uploadOptions) {
  const texture = vtkOpenGLTexture.newInstance();
  texture.setOpenGLRenderWindow(openGLRenderWindow);
  // Use norm16 for scalar texture if the extension is available
  // and linear filtering works (filter is set at render time)
  texture.setOglNorm16Ext(
    supportsNorm16Linear()
      ? openGLRenderWindow.getContext().getExtension('EXT_texture_norm16')
      : null
  );
  texture.resetFormatAndType();
  texture.create3DFilterableFromDataArray(uploadOptions);
  ownTextures.add(texture);
  return texture;
}

export function updateScalarTexture({
  openGLRenderWindow,
  imageData,
  property,
  preferSizeOverAccuracy,
}) {
  const scalars = imageData.getPointData().getScalars();
  const cached = openGLRenderWindow.getGraphicsResourceForObject(scalars);
  const hash = getImageDataHash(imageData, scalars);
  const updatedExtents = property?.getUpdatedExtents() ?? [];
  if (updatedExtents.length) {
    property.setUpdatedExtents([]);
  }
  const [width, height, depth] = imageData.getDimensions();
  const upload = { width, height, depth, dataArray: scalars };

  const hasTexture = !!cached?.oglObject?.getHandle();
  // Storage for another data type may not take these values
  const dataType = scalars.getDataType();
  const fitsDataType =
    (scalarTypes.get(cached?.oglObject) ?? dataType) === dataType;
  // Mappers sharing the scalars get the most accurate storage any of them
  // needs, whichever of them draws first. A patch cannot change the storage.
  const isHalfFloat = hasTexture && cached.oglObject.useHalfFloat();
  const isTooCoarse =
    isHalfFloat &&
    ownTextures.has(cached.oglObject) &&
    outgrowsHalfFloat(scalars, preferSizeOverAccuracy);
  const isReusable = hasTexture && !isTooCoarse;
  const patch = isReusable && fitsDataType && updatedExtents.length > 0;
  const texture =
    patch || (isReusable && cached.hash === hash)
      ? cached.oglObject
      : createScalarTexture(openGLRenderWindow, {
          ...upload,
          preferSizeOverAccuracy:
            preferSizeOverAccuracy &&
            (isHalfFloat || !hasTexture || !fitsDataType),
        });
  if (patch) {
    texture.create3DFilterableFromDataArray({
      ...upload,
      preferSizeOverAccuracy,
      updatedExtents,
    });
  }
  scalarTypes.set(texture, dataType);
  // A patched texture also matches the current scalars for every user.
  openGLRenderWindow.setGraphicsResourceForObject(scalars, texture, hash);
  return texture;
}

export default {
  getTransferFunctionsHash,
  getImageDataHash,
  updateScalarTexture,
};

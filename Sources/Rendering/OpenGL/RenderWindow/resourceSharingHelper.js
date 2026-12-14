import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import vtkOpenGLTexture from 'vtk.js/Sources/Rendering/OpenGL/Texture';
import { Filter } from 'vtk.js/Sources/Rendering/OpenGL/Texture/Constants';
import isExactInHalfFloat from 'vtk.js/Sources/Rendering/OpenGL/Texture/isExactInHalfFloat';
import supportsNorm16Linear from 'vtk.js/Sources/Rendering/OpenGL/Texture/supportsNorm16Linear';

const { VtkDataTypes } = vtkDataArray;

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
  // Any mapper sharing the texture may sample it linearly, so it is stored in
  // a format this device can filter
  texture.setMinificationFilter(Filter.LINEAR);
  texture.setMagnificationFilter(Filter.LINEAR);
  texture.resetFormatAndType();
  texture.create3DFilterableFromDataArray(uploadOptions);
  return texture;
}

// Whether the device can filter exact storage of the scalars: norm16 for 16 bit
// integers when it filters, float32 otherwise
function canFilterExactStorage(openGLRenderWindow, scalars) {
  const gl = openGLRenderWindow.getContext();
  const dataType = scalars.getDataType();
  const isShort =
    dataType === VtkDataTypes.SHORT || dataType === VtkDataTypes.UNSIGNED_SHORT;
  if (
    isShort &&
    supportsNorm16Linear() &&
    gl.getExtension('EXT_texture_norm16')
  ) {
    return true;
  }
  return !!gl.getExtension('OES_texture_float_linear');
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
  const isHalfFloat = hasTexture && cached.oglObject.useHalfFloat();
  // Mappers sharing the scalars get the most accurate storage any of them
  // needs: a half float texture is replaced by exact storage when a caller
  // needs it, and exact storage stays exact for callers that accept less.
  // Half float stays when the device cannot filter exact storage.
  const isTooCoarse =
    isHalfFloat &&
    !preferSizeOverAccuracy &&
    !isExactInHalfFloat(scalars) &&
    canFilterExactStorage(openGLRenderWindow, scalars);
  const isReusable = hasTexture && !isTooCoarse;
  const patch = isReusable && fitsDataType && updatedExtents.length > 0;
  const texture =
    patch || (isReusable && cached.hash === hash)
      ? cached.oglObject
      : createScalarTexture(openGLRenderWindow, {
          ...upload,
          preferSizeOverAccuracy:
            preferSizeOverAccuracy && (!hasTexture || isHalfFloat),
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

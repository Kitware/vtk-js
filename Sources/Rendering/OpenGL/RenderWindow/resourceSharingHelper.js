import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import { InterpolationType } from 'vtk.js/Sources/Rendering/Core/ImageProperty/Constants';
import vtkOpenGLTexture from 'vtk.js/Sources/Rendering/OpenGL/Texture';
import { Filter } from 'vtk.js/Sources/Rendering/OpenGL/Texture/Constants';
import isExactInHalfFloat from 'vtk.js/Sources/Rendering/OpenGL/Texture/isExactInHalfFloat';
import overflowsHalfFloat from 'vtk.js/Sources/Rendering/OpenGL/Texture/overflowsHalfFloat';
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

// Data type of the scalars that each texture holds. A texture that an
// application registered has none until updateScalarTexture first returns it.
const scalarTypes = new WeakMap();
// Textures that vtk.js uploaded. Those of applications are drawn as they are.
const ownTextures = new WeakSet();

export function trackScalarTexture(texture, scalars) {
  ownTextures.add(texture);
  scalarTypes.set(texture, scalars.getDataType());
}

function createScalarTexture(openGLRenderWindow, filter, uploadOptions) {
  const texture = vtkOpenGLTexture.newInstance();
  texture.setOpenGLRenderWindow(openGLRenderWindow);
  // Use norm16 for scalar texture if the extension is available
  // and linear filtering works (filter is set at render time)
  texture.setOglNorm16Ext(
    supportsNorm16Linear()
      ? openGLRenderWindow.getContext().getExtension('EXT_texture_norm16')
      : null
  );
  // With linear filters, the upload takes a format that this device can filter
  texture.setMinificationFilter(filter);
  texture.setMagnificationFilter(filter);
  texture.resetFormatAndType();
  texture.create3DFilterableFromDataArray(uploadOptions);
  trackScalarTexture(texture, uploadOptions.dataArray);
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

// Hash of a texture that did not hold the scalars when they were last
// requested. Updated extents only cover later changes, so it needs a full
// upload.
const OUTDATED = 'outdated';

// Core objects of the second, exact textures. The scalars themselves are the
// core object of the texture that every mapper can sample.
const exactCoreObjects = new WeakMap();

function getExactCoreObject(scalars) {
  if (!exactCoreObjects.has(scalars)) {
    exactCoreObjects.set(scalars, {});
  }
  return exactCoreObjects.get(scalars);
}

// Whether every mapper draws the texture of the scalars, so that none needs a
// second one: storage that is not half float suits them all, and a texture that
// an application registered is drawn as it is
const suitsEveryMapper = (resource, hash) =>
  !!resource?.oglObject?.getHandle() &&
  resource.hash === hash &&
  (!ownTextures.has(resource.oglObject) || !resource.oglObject.useHalfFloat());

export function canReuseScalarTexture(openGLRenderWindow, imageData, texture) {
  const scalars = imageData.getPointData().getScalars();
  const [shared, second] = [scalars, exactCoreObjects.get(scalars)].map(
    openGLRenderWindow.getGraphicsResourceForObject
  );
  const isSuperseded =
    second?.oglObject === texture &&
    suitsEveryMapper(shared, getImageDataHash(imageData, scalars));
  return !!texture?.getHandle() && !isSuperseded;
}

export function updateScalarTexture({
  openGLRenderWindow,
  imageData,
  property,
  preferSizeOverAccuracy,
  samplesNearest = property?.getInterpolationType() ===
    InterpolationType.NEAREST,
}) {
  const scalars = imageData.getPointData().getScalars();
  const hash = getImageDataHash(imageData, scalars);
  const [width, height, depth] = imageData.getDimensions();
  const upload = { width, height, depth, dataArray: scalars };

  const getResource = (coreObject) => {
    const resource =
      openGLRenderWindow.getGraphicsResourceForObject(coreObject);
    return resource?.oglObject?.getHandle() ? resource : null;
  };
  const getResources = () =>
    [scalars, exactCoreObjects.get(scalars)].map(getResource).filter(Boolean);
  // Storage for another data type may not take these values, and its precision
  // says nothing about them
  const dataType = scalars.getDataType();
  const fitsDataType = ({ oglObject }) =>
    (scalarTypes.get(oglObject) ?? dataType) === dataType;

  // One exact texture serves every mapper if the device can filter it. Values
  // beyond the half float range are stored as float32 on any device.
  const canShareExact = () =>
    canFilterExactStorage(openGLRenderWindow, scalars) ||
    overflowsHalfFloat(scalars);
  // Mappers sharing the scalars get the most accurate storage any of them
  // needs: a half float texture is replaced by exact storage when a caller
  // needs it, and exact storage stays exact for callers that accept less.
  const isTooCoarse = (resource) =>
    resource.coreObject === scalars &&
    ownTextures.has(resource.oglObject) &&
    resource.oglObject.useHalfFloat() &&
    !preferSizeOverAccuracy &&
    !isExactInHalfFloat(scalars) &&
    canShareExact();

  const updatedExtents = property?.getUpdatedExtents() ?? [];
  if (updatedExtents.length) {
    property.setUpdatedExtents([]);
    getResources()
      .filter(
        (resource) =>
          resource.hash !== OUTDATED &&
          fitsDataType(resource) &&
          !isTooCoarse(resource)
      )
      .forEach(({ coreObject, oglObject }) => {
        oglObject.create3DFilterableFromDataArray({
          ...upload,
          preferSizeOverAccuracy,
          updatedExtents,
        });
        // A patched texture also matches the current scalars for every user
        openGLRenderWindow.setGraphicsResourceForObject(
          coreObject,
          oglObject,
          hash
        );
      });
  }
  getResources()
    .filter((resource) => resource.hash !== hash)
    .forEach(({ coreObject, oglObject }) =>
      openGLRenderWindow.setGraphicsResourceForObject(
        coreObject,
        oglObject,
        OUTDATED
      )
    );

  const shared = getResource(scalars);
  if (suitsEveryMapper(shared, hash)) {
    scalarTypes.set(shared.oglObject, dataType);
    return shared;
  }

  // Where one texture cannot be both exact and filtered, mappers that need
  // exact values and do not filter them share a second one. Once it exists, it
  // also serves mappers that accept less, instead of half float beside it.
  const usesSecond =
    samplesNearest &&
    !isExactInHalfFloat(scalars) &&
    !canShareExact() &&
    (!preferSizeOverAccuracy || !!getResource(exactCoreObjects.get(scalars)));
  const coreObject = usesSecond ? getExactCoreObject(scalars) : scalars;
  const resource = getResource(coreObject);
  const previous = resource && fitsDataType(resource) ? resource : null;
  if (previous?.hash !== hash || isTooCoarse(previous)) {
    const texture = createScalarTexture(
      openGLRenderWindow,
      usesSecond ? Filter.NEAREST : Filter.LINEAR,
      {
        ...upload,
        preferSizeOverAccuracy:
          preferSizeOverAccuracy &&
          !usesSecond &&
          (!previous || previous.oglObject.useHalfFloat()),
      }
    );
    openGLRenderWindow.setGraphicsResourceForObject(coreObject, texture, hash);
  }
  return openGLRenderWindow.getGraphicsResourceForObject(coreObject);
}

export default {
  getTransferFunctionsHash,
  getImageDataHash,
  trackScalarTexture,
  canReuseScalarTexture,
  updateScalarTexture,
};

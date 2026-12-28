import { afterEach, it, expect, vi } from 'vitest';
import testUtils from 'vtk.js/Sources/Testing/testUtils';
import { createTrackedRenderView } from 'vtk.js/Sources/Testing/renderTestUtils';

import vtkColorTransferFunction from 'vtk.js/Sources/Rendering/Core/ColorTransferFunction';
import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import vtkImageCPRMapper from 'vtk.js/Sources/Rendering/Core/ImageCPRMapper';
import vtkImageData from 'vtk.js/Sources/Common/DataModel/ImageData';
import vtkImageResliceMapper from 'vtk.js/Sources/Rendering/Core/ImageResliceMapper';
import vtkImageSlice from 'vtk.js/Sources/Rendering/Core/ImageSlice';
import vtkOpenGLTexture from 'vtk.js/Sources/Rendering/OpenGL/Texture';
import vtkPiecewiseFunction from 'vtk.js/Sources/Common/DataModel/PiecewiseFunction';
import vtkPlane from 'vtk.js/Sources/Common/DataModel/Plane';
import vtkPolyData from 'vtk.js/Sources/Common/DataModel/PolyData';
import vtkRenderer from 'vtk.js/Sources/Rendering/Core/Renderer';
import vtkVolume from 'vtk.js/Sources/Rendering/Core/Volume';
import vtkVolumeMapper from 'vtk.js/Sources/Rendering/Core/VolumeMapper';
import vtkVolumeProperty from 'vtk.js/Sources/Rendering/Core/VolumeProperty';
import { Filter } from 'vtk.js/Sources/Rendering/OpenGL/Texture/Constants';
import { getImageDataHash } from 'vtk.js/Sources/Rendering/OpenGL/RenderWindow/resourceSharingHelper';

const { VtkDataTypes } = vtkDataArray;

// Half float stores 4097 as 4096, so the slice shows black instead of white
const exactValue = 4096;
const roundedValue = 4097;
const sideLen = 5;
const center = (sideLen - 1) / 2;
const WHITE = [255, 255, 255];
const BLACK = [0, 0, 0];
const wholeExtent = [0, sideLen - 1, 0, sideLen - 1, 0, sideLen - 1];
// Neither float32 nor norm16 can be filtered, as on many phones
const NO_FILTERING = ['EXT_texture_norm16', 'OES_texture_float_linear'];
const deviceFiltersFloats =
  !__VTK_TEST_NO_WEBGL__ &&
  !!document
    .createElement('canvas')
    .getContext('webgl2')
    ?.getExtension('OES_texture_float_linear');

let gc = null;

// Runs even if the test fails or is skipped
afterEach(() => {
  gc?.releaseResources();
  gc = null;
  vi.restoreAllMocks();
});

function createImageData(value, ArrayType = Int16Array) {
  const values = new ArrayType(sideLen ** 3).fill(value);
  const imageData = vtkImageData.newInstance();
  imageData.setExtent(0, sideLen - 1, 0, sideLen - 1, 0, sideLen - 1);
  imageData
    .getPointData()
    .setScalars(vtkDataArray.newInstance({ numberOfComponents: 1, values }));
  return imageData;
}

// Fully transparent, so the slice stays visible while the volume shares its
// scalar texture
function createVolume(imageData) {
  const mapper = gc.registerResource(vtkVolumeMapper.newInstance());
  mapper.setInputData(imageData);
  const volume = gc.registerResource(vtkVolume.newInstance());
  volume.setMapper(mapper);
  const opacity = gc.registerResource(vtkPiecewiseFunction.newInstance());
  opacity.addPoint(exactValue, 0);
  opacity.addPoint(roundedValue, 0);
  volume.getProperty().setScalarOpacity(0, opacity);
  volume.getProperty().setPreferSizeOverAccuracy(true);
  return volume;
}

// Black where it samples 4096 and white from 4097 on
function createOpaqueVolume(imageData) {
  const volume = createVolume(imageData);
  const property = volume.getProperty();
  property.setPreferSizeOverAccuracy(false);
  property.setInterpolationTypeToNearest();
  const color = gc.registerResource(vtkColorTransferFunction.newInstance());
  color.addRGBPoint(exactValue, 0, 0, 0);
  color.addRGBPoint(roundedValue, 1, 1, 1);
  property.setRGBTransferFunction(0, color);
  const opacity = gc.registerResource(vtkPiecewiseFunction.newInstance());
  opacity.addPoint(exactValue, 1);
  property.setScalarOpacity(0, opacity);
  return volume;
}

// White where the slice samples 4097, black where it samples 4096. Its mapper
// does not prefer size over accuracy.
function createSliceOfMapper(mapper) {
  const slice = gc.registerResource(vtkImageSlice.newInstance());
  slice.setMapper(gc.registerResource(mapper));
  const property = slice.getProperty();
  property.setInterpolationTypeToNearest();
  property.setColorWindow(1);
  property.setColorLevel(exactValue + 0.5);
  return slice;
}

function createSlice(imageData) {
  const mapper = vtkImageResliceMapper.newInstance();
  mapper.setInputData(imageData);
  mapper.setSlicePlane(
    vtkPlane.newInstance({
      origin: [center, center, center],
      normal: [0, 0, 1],
    })
  );
  return createSliceOfMapper(mapper);
}

function createCurvedSlice(imageData) {
  const centerline = gc.registerResource(vtkPolyData.newInstance());
  centerline
    .getPoints()
    .setData(Float32Array.of(center, center, 1, center, center, sideLen - 2));
  centerline.getLines().setData(Uint16Array.of(2, 0, 1));
  const mapper = vtkImageCPRMapper.newInstance();
  mapper.setInputData(imageData);
  mapper.setCenterlineData(centerline);
  mapper.setUseUniformOrientation(true);
  mapper.setWidth(sideLen - 1);
  return createSliceOfMapper(mapper);
}

// Draws the props on top of what the lower layers have drawn
function addLayer(renderWindow, layer, prop) {
  const renderer = gc.registerResource(
    vtkRenderer.newInstance({ layer, preserveColorBuffer: true })
  );
  renderer.addViewProp(prop);
  renderWindow.setNumberOfLayers(layer + 1);
  renderWindow.addRenderer(renderer);
  renderer.resetCamera();
  return renderer;
}

// Returns a function that counts the 3D textures allocated since
function trackAllocations() {
  const allocations = ['texStorage3D', 'texImage3D'].map((method) =>
    vi.spyOn(WebGL2RenderingContext.prototype, method)
  );
  return () =>
    allocations.reduce((count, spy) => count + spy.mock.calls.length, 0);
}

function createHalfFloatTexture(view, scalars) {
  const texture = vtkOpenGLTexture.newInstance();
  texture.setOpenGLRenderWindow(view);
  texture.setMinificationFilter(Filter.LINEAR);
  texture.setMagnificationFilter(Filter.LINEAR);
  texture.create3DFilterableFromDataArray({
    width: sideLen,
    height: sideLen,
    depth: sideLen,
    dataArray: scalars,
    preferSizeOverAccuracy: true,
  });
  return texture;
}

// Registers a half float texture that holds other scalars than the image
function registerTexture(view, imageData, streamedScalars) {
  const texture = createHalfFloatTexture(view, streamedScalars);
  expect(texture.useHalfFloat()).toBe(true);
  const scalars = imageData.getPointData().getScalars();
  view.setGraphicsResourceForObject(
    scalars,
    texture,
    getImageDataHash(imageData, scalars)
  );
}

function createScene(hiddenExtensions) {
  gc = testUtils.createGarbageCollector();
  const { renderer, renderWindow, view } = createTrackedRenderView(gc);
  const gl = view.getContext();
  const getExtension = gl.getExtension.bind(gl);
  vi.spyOn(gl, 'getExtension').mockImplementation((name) =>
    hiddenExtensions.includes(name) ? null : getExtension(name)
  );
  // Reads the center pixel in the same task, before the frame is presented
  const renderCenter = () => {
    renderWindow.render();
    expect(gl.getError()).toBe(gl.NO_ERROR);
    const [x, y] = view.getSize().map((size) => Math.floor(size / 2));
    return Array.from(view.getPixelData(x, y, x, y).slice(0, 3));
  };
  return { renderer, renderWindow, view, renderCenter };
}

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'keeps full precision for a slice sharing scalars with a volume preferring size',
  () => {
    // Without norm16, the volume gets half float
    const { renderer, renderWindow, renderCenter } = createScene([
      'EXT_texture_norm16',
    ]);
    const imageData = createImageData(roundedValue);
    // The volume's layer renders first, so the volume uploads the scalars
    // before the slice reads them
    renderer.addVolume(createVolume(imageData));
    const sliceRenderer = gc.registerResource(vtkRenderer.newInstance());
    sliceRenderer.setLayer(1);
    sliceRenderer.setPreserveColorBuffer(true);
    sliceRenderer.addActor(createSlice(imageData));
    renderWindow.setNumberOfLayers(2);
    renderWindow.addRenderer(sliceRenderer);
    renderer.resetCamera();
    sliceRenderer.resetCamera();
    expect(renderCenter()).toEqual(WHITE);
    expect(renderCenter()).toEqual(WHITE);

    // New scalars are uploaded once, at the exact storage the slice needs,
    // although the volume asks for them first.
    const allocations = ['texStorage3D', 'texImage3D'].map((method) =>
      vi.spyOn(WebGL2RenderingContext.prototype, method)
    );
    imageData.getPointData().getScalars().modified();
    expect(renderCenter()).toEqual(WHITE);
    expect(
      allocations.reduce((count, spy) => count + spy.mock.calls.length, 0)
    ).toBe(1);
  }
);

it
  .skipIf(__VTK_TEST_NO_WEBGL__)
  .each([[['EXT_texture_norm16']], [NO_FILTERING]])(
  'stores streamed scalars exactly once their range leaves the exact half float range, without %s',
  (hiddenExtensions) => {
    const { renderer, renderWindow, renderCenter } =
      createScene(hiddenExtensions);
    const imageData = createImageData(0);
    const scalars = imageData.getPointData().getScalars();
    // Half float is exact for the first scalars, so the slice shares the
    // volume's half float texture
    renderer.addVolume(createVolume(imageData));
    const slice = createSlice(imageData);
    const sliceRenderer = gc.registerResource(vtkRenderer.newInstance());
    sliceRenderer.setLayer(1);
    sliceRenderer.setPreserveColorBuffer(true);
    sliceRenderer.addActor(slice);
    renderWindow.setNumberOfLayers(2);
    renderWindow.addRenderer(sliceRenderer);
    renderer.resetCamera();
    sliceRenderer.resetCamera();
    expect(renderCenter()).toEqual(BLACK);

    // Streams the slice through the center at a value half float rounds
    const z = center;
    scalars
      .getData()
      .fill(roundedValue, z * sideLen ** 2, (z + 1) * sideLen ** 2);
    scalars.dataChange();
    slice
      .getProperty()
      .setUpdatedExtents([[0, sideLen - 1, 0, sideLen - 1, z, z]]);
    imageData.modified();
    expect(renderCenter()).toEqual(WHITE);
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__).each([
  ['exactly once the first component', [roundedValue, 0], false],
  ['exactly once the last component', [0, roundedValue], false],
  // Only the magnitude is beyond 2048
  ['as half float while no component', [2000, 2000], true],
])(
  'stores streamed scalars %s leaves the exact half float range',
  (_, tuple, isHalfFloat) => {
    const { renderer, view, renderCenter } = createScene(NO_FILTERING);
    const imageData = createImageData(0);
    const scalars = vtkDataArray.newInstance({
      numberOfComponents: 2,
      values: new Int16Array(2 * sideLen ** 3),
    });
    imageData.getPointData().setScalars(scalars);
    const slice = createSlice(imageData);
    renderer.addActor(slice);
    renderer.resetCamera();
    const usesHalfFloat = () => {
      renderCenter();
      return view
        .getViewNodeFor(slice.getMapper())
        .getScalarTextures()[0]
        .useHalfFloat();
    };
    expect(usesHalfFloat()).toBe(true);

    const countAllocations = trackAllocations();
    scalars.setTuple(0, tuple);
    scalars.dataChange();
    slice.getProperty().setUpdatedExtents([[0, 0, 0, 0, 0, 0]]);
    expect(usesHalfFloat()).toBe(isHalfFloat);
    // Half float storage takes the extents
    expect(countAllocations()).toBe(isHalfFloat ? 0 : 1);
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'keeps full precision for a linear slice when the device cannot filter exact storage',
  () => {
    const { renderer, renderWindow, renderCenter } = createScene(NO_FILTERING);
    const imageData = createImageData(roundedValue);
    renderer.addVolume(createVolume(imageData));
    const slice = createSlice(imageData);
    slice.getProperty().setInterpolationTypeToLinear();
    const sliceRenderer = gc.registerResource(vtkRenderer.newInstance());
    sliceRenderer.setLayer(1);
    sliceRenderer.setPreserveColorBuffer(true);
    sliceRenderer.addActor(slice);
    renderWindow.setNumberOfLayers(2);
    renderWindow.addRenderer(sliceRenderer);
    renderer.resetCamera();
    sliceRenderer.resetCamera();
    // The slice does not prefer size, so the texture is exact, and new scalars
    // are uploaded once
    expect(renderCenter()).toEqual(WHITE);
    const allocations = ['texStorage3D', 'texImage3D'].map((method) =>
      vi.spyOn(WebGL2RenderingContext.prototype, method)
    );
    imageData.getPointData().getScalars().modified();
    expect(renderCenter()).toEqual(WHITE);
    expect(
      allocations.reduce((count, spy) => count + spy.mock.calls.length, 0)
    ).toBe(1);
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'draws volume inputs that share scalars and differ in size preference',
  () => {
    const { renderer, renderCenter } = createScene(['EXT_texture_norm16']);
    const imageData = createImageData(roundedValue);
    const volume = createVolume(imageData);
    volume.getMapper().addInputData(imageData);
    const exactProperty = volume.getProperty(1);
    exactProperty.setPreferSizeOverAccuracy(false);
    const opacity = gc.registerResource(vtkPiecewiseFunction.newInstance());
    opacity.addPoint(exactValue, 0);
    opacity.addPoint(roundedValue, 1);
    exactProperty.setScalarOpacity(0, opacity);
    exactProperty.setScalarOpacityUnitDistance(0, 0.01);
    renderer.addVolume(volume);
    renderer.resetCamera();
    // Opaque only if the second input samples 4097 rather than 4096
    const firstFrame = renderCenter();
    expect(firstFrame).not.toEqual(BLACK);
    expect(renderCenter()).toEqual(firstFrame);
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'shares one exact texture between a volume and nearest slices',
  () => {
    const { renderer, renderWindow, view, renderCenter } =
      createScene(NO_FILTERING);
    const imageData = createImageData(roundedValue);
    renderer.addVolume(createVolume(imageData));
    renderer.resetCamera();
    renderCenter();

    const sliceRenderers = [1, 2].map((layer) =>
      addLayer(renderWindow, layer, createSlice(imageData))
    );
    expect(renderCenter()).toEqual(WHITE);

    // New scalars are uploaded once
    const countAllocations = trackAllocations();
    imageData.getPointData().getScalars().modified();
    expect(renderCenter()).toEqual(WHITE);
    expect(countAllocations()).toBe(1);
    // Views that are drawn in turn keep it
    const renderers = [renderer, ...sliceRenderers];
    renderers.forEach((drawn) => {
      renderers.forEach((other) => other.setDraw(other === drawn));
      renderCenter();
    });
    expect(countAllocations()).toBe(1);
    renderers.forEach((other) => other.setDraw(true));

    // It comes back after a release of all graphics resources
    const memory = view.getGraphicsMemoryInfo();
    view.releaseGraphicsResources();
    expect(renderCenter()).toEqual(WHITE);
    expect(view.getGraphicsMemoryInfo()).toBe(memory);
  }
);

const bytesPerVoxel = (scalars, texture) => {
  if (scalars.getDataType() === VtkDataTypes.UNSIGNED_CHAR) {
    return 1;
  }
  return texture.useHalfFloat() ? 2 : 4;
};

// Bytes per voxel of the textures that a linear and a nearest slice draw
it
  .skipIf(__VTK_TEST_NO_WEBGL__)
  .each([
    ['integers that half float rounds', Int16Array, 4097, NO_FILTERING, [4]],
    ['floats', Float32Array, 0.1, NO_FILTERING, [2]],
    ['integers that half float stores', Int16Array, 2047, NO_FILTERING, [2]],
    ['bytes', Uint8Array, 255, NO_FILTERING, [1]],
    [
      'values beyond the half float range',
      Float32Array,
      1e5,
      NO_FILTERING,
      [4],
    ],
    ...(deviceFiltersFloats
      ? [['floats that the device can filter', Float32Array, 0.1, [], [4]]]
      : []),
  ])(
  'keeps one texture of %s',
  (_, ArrayType, value, hiddenExtensions, expected) => {
    [
      ['linear', 'nearest'],
      ['nearest', 'linear'],
    ].forEach((interpolations) => {
      const { renderer, view, renderCenter } = createScene(hiddenExtensions);
      const imageData = createImageData(value, ArrayType);
      const slices = interpolations.map((interpolation) => {
        const slice = createSlice(imageData);
        if (interpolation === 'linear') {
          slice.getProperty().setInterpolationTypeToLinear();
        }
        renderer.addActor(slice);
        return slice;
      });
      renderer.resetCamera();
      // The second frame would show a texture that the first one replaced
      renderCenter();
      renderCenter();
      const textures = new Set(
        slices.flatMap((slice) =>
          view.getViewNodeFor(slice.getMapper()).getScalarTextures()
        )
      );
      const scalars = imageData.getPointData().getScalars();
      expect(
        [...textures].map((texture) => bytesPerVoxel(scalars, texture)).sort()
      ).toEqual(expected);
      gc.releaseResources();
      vi.restoreAllMocks();
    });
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__).each([
  ['modified', (scalars) => scalars.dataChange()],
  ['unmodified', () => {}],
])(
  'updates a slice and a volume sharing %s scalars with the extents of the slice',
  (_, change) => {
    const { renderer, renderWindow, renderCenter } = createScene(NO_FILTERING);
    const imageData = createImageData(exactValue);
    // Half float stores this value exactly
    const nextValue = exactValue + 4;
    const slice = createSlice(imageData);
    renderer.addActor(slice);
    renderer.resetCamera();
    const volume = createOpaqueVolume(imageData);
    volume.getProperty().setInterpolationTypeToLinear();
    addLayer(renderWindow, 1, volume);
    // The opaque volume hides the slice
    const renderBoth = () => {
      const top = renderCenter();
      volume.setVisibility(false);
      const below = renderCenter();
      volume.setVisibility(true);
      return [top, below];
    };
    expect(renderBoth()).toEqual([BLACK, BLACK]);

    const countAllocations = trackAllocations();
    const scalars = imageData.getPointData().getScalars();
    scalars.getData().fill(nextValue);
    change(scalars);
    slice.getProperty().setUpdatedExtents([wholeExtent]);
    imageData.modified();
    expect(renderBoth()).toEqual([WHITE, WHITE]);
    expect(countAllocations()).toBe(0);
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__).each([
  ['nearest', 'linear', 'hidden'],
  ['linear', 'nearest', 'hidden'],
  ['nearest', 'linear', 'removed'],
  ['linear', 'nearest', 'removed'],
])(
  'draws all new scalars in a hidden %s slice after extents that follow a change drawn by a %s slice, now %s',
  (hiddenInterpolation, drawnInterpolation, state) => {
    const { renderer, renderCenter } = createScene(NO_FILTERING);
    const imageData = createImageData(exactValue);
    const [hidden, drawn] = [hiddenInterpolation, drawnInterpolation].map(
      (interpolation) => {
        const slice = createSlice(imageData);
        if (interpolation === 'linear') {
          slice.getProperty().setInterpolationTypeToLinear();
        }
        renderer.addActor(slice);
        return slice;
      }
    );
    renderer.resetCamera();
    expect(renderCenter()).toEqual(BLACK);

    // Half float stores the new value exactly
    const scalars = imageData.getPointData().getScalars();
    scalars.getData().fill(exactValue + 4);
    scalars.dataChange();
    hidden.setVisibility(false);
    expect(renderCenter()).toEqual(WHITE);

    // The extents hold a corner, and the pixel is in the center
    scalars.getData()[0] = exactValue;
    scalars.dataChange();
    [hidden, drawn].forEach((slice) => {
      slice.getProperty().setUpdatedExtents([[0, 0, 0, 0, 0, 0]]);
    });
    hidden.setVisibility(true);
    if (state === 'hidden') {
      drawn.setVisibility(false);
    } else {
      renderer.removeActor(drawn);
    }
    expect(renderCenter()).toEqual(WHITE);
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__).each([
  ['nearest', 'linear'],
  ['linear', 'nearest'],
])(
  'draws all scalars that return to a data type with extents, when a %s slice missed the type between and a %s slice drew it',
  (...interpolations) => {
    const { renderer, renderCenter } = createScene(NO_FILTERING);
    const imageData = createImageData(exactValue);
    const setScalars = (ArrayType, corner, value) => {
      const values = new ArrayType(sideLen ** 3).fill(value);
      values[0] = corner;
      imageData.getPointData().getScalars().setData(values);
    };
    // Half float rounds the corner, so the slices share an exact texture
    setScalars(Int16Array, roundedValue, exactValue);
    const slices = interpolations.map((interpolation) => {
      const slice = createSlice(imageData);
      if (interpolation === 'linear') {
        slice.getProperty().setInterpolationTypeToLinear();
      }
      renderer.addActor(slice);
      return slice;
    });
    renderer.resetCamera();
    expect(renderCenter()).toEqual(BLACK);

    slices[0].setVisibility(false);
    setScalars(Float32Array, roundedValue, exactValue + 4);
    expect(renderCenter()).toEqual(WHITE);

    // The extents hold the corner, and the pixel is in the center
    setScalars(Int16Array, exactValue, exactValue + 4);
    slices.forEach((slice) => {
      slice.getProperty().setUpdatedExtents([[0, 0, 0, 0, 0, 0]]);
    });
    slices.forEach((shown) => {
      slices.forEach((slice) => slice.setVisibility(slice === shown));
      expect(renderCenter()).toEqual(WHITE);
    });
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'takes the same memory for a volume preferring size once its scalars are back at their data type',
  () => {
    const { renderer, view, renderCenter } = createScene([
      'EXT_texture_norm16',
    ]);
    const imageData = createImageData(roundedValue);
    renderer.addVolume(createVolume(imageData));
    renderer.resetCamera();
    renderCenter();
    const memory = view.getGraphicsMemoryInfo();

    const scalars = imageData.getPointData().getScalars();
    const values = scalars.getData();
    scalars.setData(new Uint8Array(values.length));
    renderCenter();
    expect(view.getGraphicsMemoryInfo()).toBeLessThan(memory);
    scalars.setData(values);
    renderCenter();
    expect(view.getGraphicsMemoryInfo()).toBe(memory);
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__).each([
  [true, ['EXT_texture_norm16']],
  [false, ['EXT_texture_norm16']],
  [false, NO_FILTERING],
])(
  'draws and patches a texture that an application registers for its scalars, preferring size: %s, without %s',
  (prefersSize, hiddenExtensions) => {
    const { renderer, view, renderCenter } = createScene(hiddenExtensions);
    const imageData = createImageData(exactValue);
    const scalars = imageData.getPointData().getScalars();
    // The application streams into its texture and leaves the scalars behind
    const streamed = createImageData(exactValue + 4);
    registerTexture(view, imageData, streamed.getPointData().getScalars());
    const slice = createSlice(imageData);
    slice.getMapper().setPreferSizeOverAccuracy(prefersSize);
    renderer.addActor(slice);
    renderer.resetCamera();
    expect(renderCenter()).toEqual(WHITE);

    // The extents hold a corner, and the pixel is in the center
    scalars.dataChange();
    slice.getProperty().setUpdatedExtents([[0, 0, 0, 0, 0, 0]]);
    expect(renderCenter()).toEqual(WHITE);
    slice.getProperty().setUpdatedExtents([wholeExtent]);
    expect(renderCenter()).toEqual(BLACK);
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__).each([
  ['slice', createSlice],
  ['curved slice', createCurvedSlice],
  ['volume', createOpaqueVolume],
])(
  'draws a texture that an application registers after the first frame of a %s',
  (_, createProp) => {
    const { renderer, view, renderCenter } = createScene(NO_FILTERING);
    const imageData = createImageData(exactValue);
    renderer.addViewProp(createProp(imageData));
    renderer.resetCamera();
    expect(renderCenter()).toEqual(BLACK);

    // Half float stores this value exactly
    const streamed = createImageData(exactValue + 4);
    registerTexture(view, imageData, streamed.getPointData().getScalars());
    expect(renderCenter()).toEqual(WHITE);
    expect(renderCenter()).toEqual(WHITE);
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__).each([[[]], [NO_FILTERING]])(
  'keeps drawing a texture that an application gives to a slice, without %s',
  (hiddenExtensions) => {
    const { renderer, view, renderCenter } = createScene(hiddenExtensions);
    const slices = [exactValue, exactValue + 4].map((value) =>
      createSlice(createImageData(value, Float32Array))
    );
    const [, other] = slices;
    slices.forEach(renderer.addActor);
    other.setVisibility(false);
    renderer.resetCamera();
    expect(renderCenter()).toEqual(BLACK);
    other.setVisibility(true);
    renderCenter();
    other.setVisibility(false);

    const nodes = slices.map((prop) => view.getViewNodeFor(prop.getMapper()));
    const texture = createHalfFloatTexture(
      view,
      other.getMapper().getInputData().getPointData().getScalars()
    );
    [[texture], nodes[1].getScalarTextures()].forEach((given) => {
      nodes[0].setScalarTextures(given);
      expect(renderCenter()).toEqual(WHITE);
      expect(renderCenter()).toEqual(WHITE);
      expect(nodes[0].getScalarTextures()).toEqual(given);
    });
    texture.releaseGraphicsResources();
  }
);

it
  .skipIf(__VTK_TEST_NO_WEBGL__)
  .each([[['EXT_texture_norm16']], [NO_FILTERING]])(
  'keeps full precision for a slice sharing scalars with a curved slice preferring size, without %s',
  (hiddenExtensions) => {
    const { renderer, renderWindow, renderCenter } =
      createScene(hiddenExtensions);
    const imageData = createImageData(roundedValue);
    const curvedSlice = createCurvedSlice(imageData);
    curvedSlice.getMapper().setPreferSizeOverAccuracy(true);
    renderer.addActor(curvedSlice);
    renderer.resetCamera();
    addLayer(renderWindow, 1, createSlice(imageData));
    expect(renderCenter()).toEqual(WHITE);
    expect(renderCenter()).toEqual(WHITE);
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'shares the exact texture with a nearest slice preferring size',
  () => {
    const { renderer, view, renderCenter } = createScene(NO_FILTERING);
    const imageData = createImageData(roundedValue);
    const [small, accurate] = [true, false].map((preferSizeOverAccuracy) => {
      const slice = createSlice(imageData);
      slice.getMapper().setPreferSizeOverAccuracy(preferSizeOverAccuracy);
      renderer.addActor(slice);
      return slice;
    });
    renderer.resetCamera();
    expect(renderCenter()).toEqual(WHITE);

    // From the next change on, the slices need one upload
    const countAllocations = trackAllocations();
    imageData.getPointData().getScalars().modified();
    expect(renderCenter()).toEqual(WHITE);
    expect(countAllocations()).toBe(1);
    const [[texture], [exactTexture]] = [small, accurate].map((slice) =>
      view.getViewNodeFor(slice.getMapper()).getScalarTextures()
    );
    expect(texture).toBe(exactTexture);
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'shares the exact texture of a slice with a curved slice',
  () => {
    const { renderer, view, renderCenter } = createScene(NO_FILTERING);
    const imageData = createImageData(roundedValue);
    const slice = createSlice(imageData);
    const curvedSlice = createCurvedSlice(imageData);
    [slice, curvedSlice].forEach(renderer.addActor);
    renderer.resetCamera();
    renderCenter();
    expect(renderCenter()).toEqual(WHITE);
    const [texture] = view
      .getViewNodeFor(slice.getMapper())
      .getScalarTextures();
    expect(texture).toBe(
      view.getViewNodeFor(curvedSlice.getMapper()).get('volumeTexture')
        .volumeTexture
    );
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__).each([1, 2])(
  'keeps full precision for a component forced to nearest, with %s inputs',
  (numberOfInputs) => {
    const { renderer, renderCenter } = createScene(NO_FILTERING);
    const imageData = createImageData(roundedValue);
    const volume = createOpaqueVolume(imageData);
    const property = volume.getProperty();
    property.setInterpolationTypeToLinear();
    const labelComponent = numberOfInputs - 1;
    if (numberOfInputs === 2) {
      // The label map becomes the second input, after a transparent one
      const mapper = volume.getMapper();
      mapper.setInputData(createImageData(0), 0);
      mapper.addInputData(imageData);
      property.setRGBTransferFunction(1, property.getRGBTransferFunction(0));
      property.setScalarOpacity(1, property.getScalarOpacity(0));
      property.setScalarOpacityUnitDistance(1, 0.01);
      const transparent = gc.registerResource(
        vtkPiecewiseFunction.newInstance()
      );
      transparent.addPoint(0, 0);
      property.setScalarOpacity(0, transparent);
      const labelProperty = gc.registerResource(
        vtkVolumeProperty.newInstance()
      );
      labelProperty.setInterpolationTypeToLinear();
      volume.setProperty(labelComponent, labelProperty);
    }
    property.setForceNearestInterpolation(labelComponent, true);
    renderer.addVolume(volume);
    renderer.resetCamera();
    expect(renderCenter()).toEqual(WHITE);
  }
);

import { afterEach, it, expect, vi } from 'vitest';
import testUtils from 'vtk.js/Sources/Testing/testUtils';
import { createTrackedRenderView } from 'vtk.js/Sources/Testing/renderTestUtils';

import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import vtkImageData from 'vtk.js/Sources/Common/DataModel/ImageData';
import vtkImageResliceMapper from 'vtk.js/Sources/Rendering/Core/ImageResliceMapper';
import vtkImageSlice from 'vtk.js/Sources/Rendering/Core/ImageSlice';
import vtkPiecewiseFunction from 'vtk.js/Sources/Common/DataModel/PiecewiseFunction';
import vtkPlane from 'vtk.js/Sources/Common/DataModel/Plane';
import vtkRenderer from 'vtk.js/Sources/Rendering/Core/Renderer';
import vtkVolume from 'vtk.js/Sources/Rendering/Core/Volume';
import vtkVolumeMapper from 'vtk.js/Sources/Rendering/Core/VolumeMapper';

// Half float stores 4097 as 4096, so the slice shows black instead of white
const exactValue = 4096;
const roundedValue = 4097;
const sideLen = 5;
const center = (sideLen - 1) / 2;
const WHITE = [255, 255, 255];
const BLACK = [0, 0, 0];

let gc = null;

// Runs even if the test fails or is skipped
afterEach(() => {
  gc?.releaseResources();
  gc = null;
  vi.restoreAllMocks();
});

function createImageData(value) {
  const values = new Int16Array(sideLen ** 3).fill(value);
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

// White where the slice samples 4097, black where it samples 4096. The slice
// mapper does not prefer size over accuracy.
function createSlice(imageData) {
  const mapper = gc.registerResource(vtkImageResliceMapper.newInstance());
  mapper.setInputData(imageData);
  mapper.setSlicePlane(
    vtkPlane.newInstance({
      origin: [center, center, center],
      normal: [0, 0, 1],
    })
  );
  const slice = gc.registerResource(vtkImageSlice.newInstance());
  slice.setMapper(mapper);
  const property = slice.getProperty();
  property.setInterpolationTypeToNearest();
  property.setColorWindow(1);
  property.setColorLevel(exactValue + 0.5);
  return slice;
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
  return { renderer, renderWindow, renderCenter };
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
    // although the volume asks for them first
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
  'stores streamed scalars exactly once their range leaves the exact half float range',
  () => {
    const { renderer, renderWindow, renderCenter } = createScene([
      'EXT_texture_norm16',
    ]);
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

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'keeps one filterable texture when the device cannot filter exact storage',
  () => {
    const { renderer, renderWindow, renderCenter } = createScene([
      'EXT_texture_norm16',
      'OES_texture_float_linear',
    ]);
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
    // Half float is the most accurate storage this device filters, so the
    // slice samples 4097 rounded to 4096, and new scalars are uploaded once
    expect(renderCenter()).toEqual(BLACK);
    const allocations = ['texStorage3D', 'texImage3D'].map((method) =>
      vi.spyOn(WebGL2RenderingContext.prototype, method)
    );
    imageData.getPointData().getScalars().modified();
    expect(renderCenter()).toEqual(BLACK);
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

import { afterEach, it, expect } from 'vitest';
import testUtils from 'vtk.js/Sources/Testing/testUtils';
import { createTrackedRenderView } from 'vtk.js/Sources/Testing/renderTestUtils';

import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import vtkImageData from 'vtk.js/Sources/Common/DataModel/ImageData';
import vtkImageResliceMapper from 'vtk.js/Sources/Rendering/Core/ImageResliceMapper';
import vtkImageSlice from 'vtk.js/Sources/Rendering/Core/ImageSlice';
import vtkPiecewiseFunction from 'vtk.js/Sources/Common/DataModel/PiecewiseFunction';
import vtkPlane from 'vtk.js/Sources/Common/DataModel/Plane';
import vtkVolume from 'vtk.js/Sources/Rendering/Core/Volume';
import vtkVolumeMapper from 'vtk.js/Sources/Rendering/Core/VolumeMapper';
import supportsNorm16Linear from 'vtk.js/Sources/Rendering/OpenGL/Texture/supportsNorm16Linear';

// Half float stores 4097 as 4096, so the slice shows black instead of white
const exactValue = 4096;
const roundedValue = 4097;
const sideLen = 5;

let gc = null;

// Runs even if the test fails or is skipped
afterEach(() => {
  gc?.releaseResources();
  gc = null;
});

function createImageData() {
  const values = new Int16Array(sideLen ** 3).fill(roundedValue);
  // Out of the slice, only widens the range past the exact half float range
  values[0] = exactValue;
  const imageData = vtkImageData.newInstance();
  imageData.setExtent(0, sideLen - 1, 0, sideLen - 1, 0, sideLen - 1);
  imageData
    .getPointData()
    .setScalars(vtkDataArray.newInstance({ numberOfComponents: 1, values }));
  return imageData;
}

// Fully transparent, so the slice stays visible while the volume shares its
// scalar texture
function createVolume(imageData, preferSizeOverAccuracy) {
  const mapper = gc.registerResource(vtkVolumeMapper.newInstance());
  mapper.setInputData(imageData);
  const volume = gc.registerResource(vtkVolume.newInstance());
  volume.setMapper(mapper);
  const opacity = gc.registerResource(vtkPiecewiseFunction.newInstance());
  opacity.addPoint(exactValue, 0);
  opacity.addPoint(roundedValue, 0);
  volume.getProperty().setScalarOpacity(0, opacity);
  volume.getProperty().setPreferSizeOverAccuracy(preferSizeOverAccuracy);
  return volume;
}

// White where the slice samples 4097, black where it samples 4096
function createSlice(imageData, preferSizeOverAccuracy) {
  const center = (sideLen - 1) / 2;
  const mapper = gc.registerResource(
    vtkImageResliceMapper.newInstance({ preferSizeOverAccuracy })
  );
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

function createScene() {
  gc = testUtils.createGarbageCollector();
  const { renderer, renderWindow, view } = createTrackedRenderView(gc);
  // Reads the center pixel in the same task, before the frame is presented
  const renderCenter = () => {
    renderWindow.render();
    const [x, y] = view.getSize().map((size) => Math.floor(size / 2));
    return Array.from(view.getPixelData(x, y, x, y).slice(0, 3));
  };
  return { renderer, renderCenter };
}

const WHITE = [255, 255, 255];
const BLACK = [0, 0, 0];

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'keeps the full precision of slice scalars by default',
  () => {
    const { renderer, renderCenter } = createScene();
    const imageData = createImageData();
    renderer.addActor(createSlice(imageData, false));
    renderer.resetCamera();
    expect(renderCenter()).toEqual(WHITE);
  }
);

// Norm16 is exact and as small as half float, so it is kept where usable
it.skipIf(__VTK_TEST_NO_WEBGL__ || supportsNorm16Linear())(
  'stores the scalars of a slice preferring size in half float',
  () => {
    const { renderer, renderCenter } = createScene();
    const imageData = createImageData();
    renderer.addActor(createSlice(imageData, true));
    renderer.resetCamera();
    expect(renderCenter()).toEqual(BLACK);
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__ || supportsNorm16Linear())(
  'stores scalars shared by a volume and a slice in half float when both prefer size',
  () => {
    const { renderer, renderCenter } = createScene();
    const imageData = createImageData();
    renderer.addVolume(createVolume(imageData, true));
    renderer.addActor(createSlice(imageData, true));
    renderer.resetCamera();
    expect(renderCenter()).toEqual(BLACK);
  }
);

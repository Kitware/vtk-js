import { afterEach, it, expect, vi } from 'vitest';
import testUtils from 'vtk.js/Sources/Testing/testUtils';

import vtkColorTransferFunction from 'vtk.js/Sources/Rendering/Core/ColorTransferFunction';
import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import vtkGenericRenderWindow from 'vtk.js/Sources/Rendering/Misc/GenericRenderWindow';
import vtkImageData from 'vtk.js/Sources/Common/DataModel/ImageData';
import vtkImageMapper from 'vtk.js/Sources/Rendering/Core/ImageMapper';
import vtkImageResliceMapper from 'vtk.js/Sources/Rendering/Core/ImageResliceMapper';
import vtkImageSlice from 'vtk.js/Sources/Rendering/Core/ImageSlice';
import vtkPiecewiseFunction from 'vtk.js/Sources/Common/DataModel/PiecewiseFunction';
import vtkPlane from 'vtk.js/Sources/Common/DataModel/Plane';
import vtkVolume from 'vtk.js/Sources/Rendering/Core/Volume';
import vtkVolumeMapper from 'vtk.js/Sources/Rendering/Core/VolumeMapper';

// Outside [-2048, 2048], where half float stops being exact for integers
const LOW = 10000;
const HIGH = 20000;
const BACKGROUND = [0, 0, 255];

let gc = null;

afterEach(() => {
  gc?.releaseResources();
  gc = null;
  vi.restoreAllMocks();
});

// Hides the extensions before anything asks for them: once the real
// extension is enabled, the browser filters 32-bit float whatever the mock
// says.
function createScene(hiddenExtensions = ['OES_texture_float_linear']) {
  gc = testUtils.createGarbageCollector();
  const genericRenderWindow = gc.registerResource(
    vtkGenericRenderWindow.newInstance({ listenWindowResize: false })
  );
  genericRenderWindow.setContainer(testUtils.createRenderContainer(gc));
  genericRenderWindow.resize();
  const view = genericRenderWindow.getApiSpecificRenderWindow();
  const gl = view.getContext();
  const getExtension = gl.getExtension.bind(gl);
  vi.spyOn(gl, 'getExtension').mockImplementation((name) =>
    hiddenExtensions.includes(name) ? null : getExtension(name)
  );
  const renderer = genericRenderWindow.getRenderer();
  renderer.setBackground(...BACKGROUND.map((c) => c / 255), 1);
  const renderWindow = genericRenderWindow.getRenderWindow();

  // Gray level of each image pixel on the middle row, left to right. The
  // image is gray, so the blue background and the edge pixels blended with it
  // are left out.
  const renderRow = () => {
    renderer.resetCamera();
    renderWindow.render();
    expect(gl.getError()).toBe(gl.NO_ERROR);
    const [width, height] = view.getSize();
    const y = Math.floor(height / 2);
    const pixels = view.getPixelData(0, y, width - 1, y);
    const row = [];
    for (let i = 0; i < width * 4; i += 4) {
      const [r, g, b] = pixels.slice(i, i + 3);
      if (r === g && g === b) {
        row.push(r);
      }
    }
    return row;
  };
  return { renderer, renderRow };
}

// Left column holds `left`, right column `right`
function createImageData(TypedArray, left, right, depth = 1) {
  const values = new TypedArray(2 * 2 * depth);
  for (let i = 0; i < values.length; i += 2) {
    values[i] = left;
    values[i + 1] = right;
  }
  const imageData = vtkImageData.newInstance();
  imageData.setExtent(0, 1, 0, 1, 0, depth - 1);
  imageData
    .getPointData()
    .setScalars(vtkDataArray.newInstance({ numberOfComponents: 1, values }));
  return imageData;
}

function createImageSlice(mapper, { nearest = false, window, level }) {
  const slice = gc.registerResource(vtkImageSlice.newInstance());
  slice.setMapper(mapper);
  const property = slice.getProperty();
  if (nearest) {
    property.setInterpolationTypeToNearest();
  } else {
    property.setInterpolationTypeToLinear();
  }
  property.setColorWindow(window);
  property.setColorLevel(level);
  return slice;
}

function expectDarkToBright(row) {
  expect(row.length).toBeGreaterThan(2);
  expect(row[0]).toBeLessThan(32);
  expect(row[row.length - 1]).toBeGreaterThan(223);
}

// Linear filtering between a dark and a bright column passes through gray
function expectSmooth(row) {
  expectDarkToBright(row);
  expect(row.some((r) => r > 64 && r < 192)).toBe(true);
}

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'filters a Float32 image slice when 32-bit float cannot be filtered',
  () => {
    const { renderer, renderRow } = createScene();
    const mapper = gc.registerResource(vtkImageMapper.newInstance());
    mapper.setInputData(createImageData(Float32Array, LOW, HIGH));
    renderer.addActor(
      createImageSlice(mapper, { window: HIGH - LOW, level: (LOW + HIGH) / 2 })
    );
    expectSmooth(renderRow());
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'keeps exact values for a nearest Float32 image slice',
  () => {
    const { renderer, renderRow } = createScene();
    const mapper = gc.registerResource(vtkImageMapper.newInstance());
    // Half float stores 4097 as 4096
    mapper.setInputData(createImageData(Float32Array, 4096, 4097));
    renderer.addActor(
      createImageSlice(mapper, { nearest: true, window: 1, level: 4096.5 })
    );
    const row = renderRow();
    expect(row[0]).toBe(0);
    expect(row[row.length - 1]).toBe(255);
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'filters converted scalar types when 32-bit float cannot be filtered',
  () => {
    // Int16 without norm16, and Float64, are stored as float
    [Int16Array, Float64Array].forEach((TypedArray) => {
      const { renderer, renderRow } = createScene([
        'OES_texture_float_linear',
        'EXT_texture_norm16',
      ]);
      const mapper = gc.registerResource(vtkImageMapper.newInstance());
      mapper.setInputData(createImageData(TypedArray, LOW, HIGH));
      renderer.addActor(
        createImageSlice(mapper, {
          window: HIGH - LOW,
          level: (LOW + HIGH) / 2,
        })
      );
      expectSmooth(renderRow());
      gc.releaseResources();
    });
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'shows Float32 data beyond the half float range',
  () => {
    const { renderer, renderRow } = createScene();
    const mapper = gc.registerResource(vtkImageMapper.newInstance());
    // Half float would clamp both columns to 65504
    mapper.setInputData(createImageData(Float32Array, 1e5, 2e5));
    renderer.addActor(createImageSlice(mapper, { window: 1e5, level: 1.5e5 }));
    expectDarkToBright(renderRow());
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'clamps values beyond the half float range of a volume preferring size',
  () => {
    const { renderer, renderRow } = createScene();
    const mapper = gc.registerResource(vtkVolumeMapper.newInstance());
    mapper.setInputData(createImageData(Float32Array, 0, 1e6, 2));
    const volume = gc.registerResource(vtkVolume.newInstance());
    volume.setMapper(mapper);
    const color = gc.registerResource(vtkColorTransferFunction.newInstance());
    color.addRGBPoint(0, 0, 0, 0);
    color.addRGBPoint(6e4, 1, 1, 1);
    const opacity = gc.registerResource(vtkPiecewiseFunction.newInstance());
    opacity.addPoint(0, 1);
    opacity.addPoint(1e6, 1);
    const property = volume.getProperty();
    property.setRGBTransferFunction(0, color);
    property.setScalarOpacity(0, opacity);
    property.setScalarOpacityUnitDistance(0, 0.01);
    // Half float storage, which would turn 1e6 into infinity
    property.setPreferSizeOverAccuracy(true);
    renderer.addVolume(volume);
    const row = renderRow();
    expectDarkToBright(row);
    // Brightness only grows from the dark column to the bright one
    expect(row.every((r, i) => i === 0 || r >= row[i - 1])).toBe(true);
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'keeps exact fractional values for a nearest Float32 image slice',
  () => {
    const { renderer, renderRow } = createScene();
    const mapper = gc.registerResource(vtkImageMapper.newInstance());
    // Within [-2048, 2048], yet half float stores 1 + 2 ** -11 as 1
    const fraction = 2 ** -11;
    mapper.setInputData(createImageData(Float32Array, 1, 1 + fraction));
    renderer.addActor(
      createImageSlice(mapper, {
        nearest: true,
        window: fraction / 2,
        level: 1 + fraction / 2,
      })
    );
    const row = renderRow();
    expect(row[0]).toBe(0);
    expect(row[row.length - 1]).toBe(255);
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'shows an image slice with a piecewise function when 32-bit float cannot be filtered',
  () => {
    const { renderer, renderRow } = createScene();
    const mapper = gc.registerResource(vtkImageMapper.newInstance());
    mapper.setInputData(createImageData(Uint8Array, 0, 255));
    const slice = createImageSlice(mapper, { window: 255, level: 127.5 });
    const opacity = gc.registerResource(vtkPiecewiseFunction.newInstance());
    opacity.addPoint(0, 1);
    opacity.addPoint(255, 1);
    slice.getProperty().setPiecewiseFunction(opacity);
    renderer.addActor(slice);
    expectDarkToBright(renderRow());
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'filters a Float32 reslice when 32-bit float cannot be filtered',
  () => {
    const { renderer, renderRow } = createScene();
    const mapper = gc.registerResource(vtkImageResliceMapper.newInstance());
    mapper.setInputData(createImageData(Float32Array, LOW, HIGH, 2));
    mapper.setSlicePlane(
      vtkPlane.newInstance({ origin: [0.5, 0.5, 0.5], normal: [0, 0, 1] })
    );
    renderer.addActor(
      createImageSlice(mapper, { window: HIGH - LOW, level: (LOW + HIGH) / 2 })
    );
    expectSmooth(renderRow());
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'filters a Float32 volume when 32-bit float cannot be filtered',
  () => {
    const { renderer, renderRow } = createScene();
    const mapper = gc.registerResource(vtkVolumeMapper.newInstance());
    mapper.setInputData(createImageData(Float32Array, LOW, HIGH, 2));
    const volume = gc.registerResource(vtkVolume.newInstance());
    volume.setMapper(mapper);
    const color = gc.registerResource(vtkColorTransferFunction.newInstance());
    color.addRGBPoint(LOW, 0, 0, 0);
    color.addRGBPoint(HIGH, 1, 1, 1);
    const opacity = gc.registerResource(vtkPiecewiseFunction.newInstance());
    opacity.addPoint(LOW, 1);
    opacity.addPoint(HIGH, 1);
    volume.getProperty().setRGBTransferFunction(0, color);
    volume.getProperty().setScalarOpacity(0, opacity);
    volume.getProperty().setScalarOpacityUnitDistance(0, 0.01);
    renderer.addVolume(volume);
    expectSmooth(renderRow());
  }
);

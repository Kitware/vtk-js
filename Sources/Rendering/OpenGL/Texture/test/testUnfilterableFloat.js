import { afterEach, it, expect, vi } from 'vitest';
import testUtils from 'vtk.js/Sources/Testing/testUtils';

import vtkColorTransferFunction from 'vtk.js/Sources/Rendering/Core/ColorTransferFunction';
import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import vtkGenericRenderWindow from 'vtk.js/Sources/Rendering/Misc/GenericRenderWindow';
import vtkImageCPRMapper from 'vtk.js/Sources/Rendering/Core/ImageCPRMapper';
import vtkImageData from 'vtk.js/Sources/Common/DataModel/ImageData';
import vtkImageMapper from 'vtk.js/Sources/Rendering/Core/ImageMapper';
import vtkImageResliceMapper from 'vtk.js/Sources/Rendering/Core/ImageResliceMapper';
import vtkImageSlice from 'vtk.js/Sources/Rendering/Core/ImageSlice';
import vtkPiecewiseFunction from 'vtk.js/Sources/Common/DataModel/PiecewiseFunction';
import vtkPlane from 'vtk.js/Sources/Common/DataModel/Plane';
import vtkPolyData from 'vtk.js/Sources/Common/DataModel/PolyData';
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

// Opaque volume, black at `black` and white from `white` up
function addVolume(
  renderer,
  imageData,
  { black, white, preferSizeOverAccuracy = false }
) {
  const mapper = gc.registerResource(vtkVolumeMapper.newInstance());
  mapper.setInputData(imageData);
  const volume = gc.registerResource(vtkVolume.newInstance());
  volume.setMapper(mapper);
  const color = gc.registerResource(vtkColorTransferFunction.newInstance());
  color.addRGBPoint(black, 0, 0, 0);
  color.addRGBPoint(white, 1, 1, 1);
  const opacity = gc.registerResource(vtkPiecewiseFunction.newInstance());
  opacity.addPoint(black, 1);
  opacity.addPoint(white, 1);
  const property = volume.getProperty();
  property.setRGBTransferFunction(0, color);
  property.setScalarOpacity(0, opacity);
  property.setScalarOpacityUnitDistance(0, 0.01);
  property.setPreferSizeOverAccuracy(preferSizeOverAccuracy);
  renderer.addVolume(volume);
  return property;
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
  'keeps filtering an Int16 image slice after a slice change',
  () => {
    const { renderer, renderRow } = createScene([
      'OES_texture_float_linear',
      'EXT_texture_norm16',
    ]);
    const mapper = gc.registerResource(vtkImageMapper.newInstance());
    mapper.setInputData(createImageData(Int16Array, LOW, HIGH, 2));
    renderer.addActor(
      createImageSlice(mapper, { window: HIGH - LOW, level: (LOW + HIGH) / 2 })
    );
    expectSmooth(renderRow());
    mapper.setSlice(1);
    expectSmooth(renderRow());
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'filters a Uint16 image slice reaching 65535 when 32-bit float cannot be filtered',
  () => {
    const { renderer, renderRow } = createScene([
      'OES_texture_float_linear',
      'EXT_texture_norm16',
    ]);
    const mapper = gc.registerResource(vtkImageMapper.newInstance());
    // Half float stores 65535 as 65504, within its spacing of 32 there
    mapper.setInputData(createImageData(Uint16Array, 0, 65535));
    renderer.addActor(
      createImageSlice(mapper, { window: 65535, level: 65535 / 2 })
    );
    expectSmooth(renderRow());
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
  'keeps values beyond the half float range of a volume preferring size',
  () => {
    const { renderer, renderRow } = createScene();
    // Half float would clamp 1e6 to 65504, which is nearly black here
    addVolume(renderer, createImageData(Float32Array, 0, 1e6, 2), {
      black: 0,
      white: 1e6,
      preferSizeOverAccuracy: true,
    });
    expectDarkToBright(renderRow());
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'clamps streamed values beyond the half float range of a half float volume',
  () => {
    // Float64 is converted to float32 before upload, Float32 is not
    [Float32Array, Float64Array].forEach((TypedArray) => {
      const { renderer, renderRow } = createScene();
      // Within [-2048, 2048], so stored as half float
      const imageData = createImageData(TypedArray, 0, 1000, 2);
      const property = addVolume(renderer, imageData, { black: 0, white: 6e4 });
      renderRow();
      const scalars = imageData.getPointData().getScalars();
      const values = scalars.getData();
      for (let i = 1; i < values.length; i += 2) {
        values[i] = 1e6;
      }
      scalars.dataChange();
      // Patches the half float texture, where 1e6 would become infinity
      property.setUpdatedExtents([[0, 1, 0, 1, 0, 1]]);
      const row = renderRow();
      expectDarkToBright(row);
      // Brightness only grows from the dark column to the bright one
      expect(row.every((r, i) => i === 0 || r >= row[i - 1])).toBe(true);
      // Only the uploaded copy is clamped
      expect(values[1]).toBe(1e6);
      gc.releaseResources();
    });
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

function createReslice(left, right, options) {
  const mapper = gc.registerResource(vtkImageResliceMapper.newInstance());
  mapper.setInputData(createImageData(Float32Array, left, right, 2));
  mapper.setSlicePlane(
    vtkPlane.newInstance({ origin: [0.5, 0.5, 0.5], normal: [0, 0, 1] })
  );
  return createImageSlice(mapper, options);
}

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'filters a Float32 reslice when 32-bit float cannot be filtered',
  () => {
    const { renderer, renderRow } = createScene();
    renderer.addActor(
      createReslice(LOW, HIGH, {
        window: HIGH - LOW,
        level: (LOW + HIGH) / 2,
      })
    );
    expectSmooth(renderRow());
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'filters a Float32 curved slice within the exact half float range',
  () => {
    const { renderer, renderRow } = createScene();
    const mapper = gc.registerResource(vtkImageCPRMapper.newInstance());
    mapper.setInputData(createImageData(Float32Array, 0, 1000, 2));
    const centerline = gc.registerResource(vtkPolyData.newInstance());
    centerline.getPoints().setData(Float32Array.of(0.5, 0, 0.5, 0.5, 1, 0.5));
    centerline.getLines().setData(Uint16Array.of(2, 0, 1));
    mapper.setCenterlineData(centerline);
    mapper.setUseUniformOrientation(true);
    // Wider than the image, so both columns show
    mapper.setWidth(3);
    renderer.addActor(createImageSlice(mapper, { window: 1000, level: 500 }));
    expectSmooth(renderRow());
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'keeps exact values for a nearest Float32 reslice',
  () => {
    const { renderer, renderRow } = createScene();
    renderer.addActor(
      createReslice(4096, 4097, { nearest: true, window: 1, level: 4096.5 })
    );
    const row = renderRow();
    expect(row[0]).toBe(0);
    expect(row[row.length - 1]).toBe(255);
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'keeps exact values for a nearest Float32 volume',
  () => {
    const { renderer, renderRow } = createScene();
    addVolume(renderer, createImageData(Float32Array, 4096, 4097, 2), {
      black: 4096,
      white: 4097,
    }).setInterpolationTypeToNearest();
    const row = renderRow();
    expect(row[0]).toBeLessThan(16);
    expect(row[row.length - 1]).toBeGreaterThan(239);
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'follows the interpolation type of a Float32 reslice',
  () => {
    const { renderer, renderRow } = createScene();
    // Half float stores 20001 as 20000
    const right = HIGH + 1;
    const slice = createReslice(LOW, right, {
      window: right - LOW,
      level: (LOW + right) / 2,
    });
    const property = slice.getProperty();
    renderer.addActor(slice);
    expectSmooth(renderRow());

    property.setInterpolationTypeToNearest();
    property.setColorWindow(1);
    property.setColorLevel(HIGH + 0.5);
    const row = renderRow();
    expect(row[0]).toBe(0);
    expect(row[row.length - 1]).toBe(255);

    property.setInterpolationTypeToLinear();
    property.setColorWindow(right - LOW);
    property.setColorLevel((LOW + right) / 2);
    expectSmooth(renderRow());
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'filters a Float32 volume when 32-bit float cannot be filtered',
  () => {
    const { renderer, renderRow } = createScene();
    addVolume(renderer, createImageData(Float32Array, LOW, HIGH, 2), {
      black: LOW,
      white: HIGH,
    });
    expectSmooth(renderRow());
  }
);

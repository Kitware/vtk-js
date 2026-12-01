import { it, expect } from 'vitest';
import testUtils from 'vtk.js/Sources/Testing/testUtils';
import { createTrackedRenderView } from 'vtk.js/Sources/Testing/renderTestUtils';

import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import vtkImageCPRMapper from 'vtk.js/Sources/Rendering/Core/ImageCPRMapper';
import { ProjectionMode } from 'vtk.js/Sources/Rendering/Core/ImageCPRMapper/Constants';
import vtkImageData from 'vtk.js/Sources/Common/DataModel/ImageData';
import vtkImageSlice from 'vtk.js/Sources/Rendering/Core/ImageSlice';
import vtkPolyData from 'vtk.js/Sources/Common/DataModel/PolyData';

const sideLen = 8;

// Renders a projected CPR of `valueAt(i, j, k)` along a straight centerline
// at x = 3.5, y = `centerlineY`, and returns the red channel of the center
// pixel. The projection runs along y. The color window is 10 wide around
// `colorLevel`, so the red channel is about 25.5 per unit of projected value.
function renderProjectedValue(
  gc,
  valueAt,
  {
    mode,
    slabThickness,
    numberOfSamples = 9,
    centerlineY = 3.5,
    colorLevel = 5,
  }
) {
  const { renderer, renderWindow, view } = createTrackedRenderView(gc);

  const values = new Float32Array(sideLen ** 3);
  for (let k = 0; k < sideLen; k++) {
    for (let j = 0; j < sideLen; j++) {
      for (let i = 0; i < sideLen; i++) {
        values[i + sideLen * (j + sideLen * k)] = valueAt(i, j, k);
      }
    }
  }
  const imageData = vtkImageData.newInstance();
  imageData.setDimensions(sideLen, sideLen, sideLen);
  imageData
    .getPointData()
    .setScalars(vtkDataArray.newInstance({ name: 'scalars', values }));

  const centerline = vtkPolyData.newInstance();
  centerline
    .getPoints()
    .setData(
      Float32Array.from([3.5, centerlineY, 0, 3.5, centerlineY, sideLen - 1]),
      3
    );
  centerline.getLines().setData(Uint16Array.from([2, 0, 1]));

  const mapper = gc.registerResource(vtkImageCPRMapper.newInstance());
  mapper.setUseUniformOrientation(true);
  mapper.setImageData(imageData);
  mapper.setCenterlineData(centerline);
  mapper.setWidth(4);
  mapper.setProjectionMode(mode);
  mapper.setProjectionSlabThickness(slabThickness);
  mapper.setProjectionSlabNumberOfSamples(numberOfSamples);

  const actor = gc.registerResource(vtkImageSlice.newInstance());
  actor.setMapper(mapper);
  actor.getProperty().setColorWindow(10);
  actor.getProperty().setColorLevel(colorLevel);

  renderer.addActor(actor);
  renderer.resetCamera();
  renderWindow.render();

  const gl = view.getContext();
  const pixel = new Uint8Array(4);
  gl.readPixels(100, 100, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  return pixel[0];
}

const projectionModes = [
  ['MIN', ProjectionMode.MIN],
  ['MAX', ProjectionMode.MAX],
  ['AVERAGE', ProjectionMode.AVERAGE],
];

// The projected value is the middle of the color window
function expectMidGray(red) {
  expect(red).toBeGreaterThan(120);
  expect(red).toBeLessThan(135);
}

it.skipIf(__VTK_TEST_NO_WEBGL__).each(projectionModes)(
  'projects a constant value above 1 with %s',
  (_name, mode) => {
    const gc = testUtils.createGarbageCollector();
    // MIN used to start from 1, so it never went above 1
    expectMidGray(
      renderProjectedValue(gc, () => 5, { mode, slabThickness: 2 })
    );
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__).each(projectionModes)(
  'projects a constant value below 0 with %s',
  (_name, mode) => {
    const gc = testUtils.createGarbageCollector();
    // MAX used to start from 0, so it never went below 0
    expectMidGray(
      renderProjectedValue(gc, () => -5, {
        mode,
        slabThickness: 2,
        colorLevel: -5,
      })
    );
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'averages only the samples inside the image',
  () => {
    const gc = testUtils.createGarbageCollector();
    // The slab is centered on y = 1 and samples y = -7, -5, ..., 9. Only
    // y = 1, 3, 5, 7 are inside, where the image reads 0.5, 2.5, 4.5, 6.5
    // (the value is y, linearly interpolated). Their average is 3.5;
    // counting the outside samples as the edge texels gives about 2.3.
    const red = renderProjectedValue(gc, (_i, j) => j, {
      mode: ProjectionMode.AVERAGE,
      slabThickness: 16,
      centerlineY: 1,
    });
    expect(red).toBeGreaterThan(80);
    expect(red).toBeLessThan(100);
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__).each(projectionModes)(
  'uses the center value when no %s sample is inside the image',
  (_name, mode) => {
    const gc = testUtils.createGarbageCollector();
    // Two samples at y = -19 and y = 21 are both outside. The center, y = 1,
    // reads 0.5; the clamped edge texels would give 0 and 7.
    const red = renderProjectedValue(gc, (_i, j) => j, {
      mode,
      slabThickness: 40,
      numberOfSamples: 2,
      centerlineY: 1,
    });
    expect(red).toBeGreaterThan(5);
    expect(red).toBeLessThan(25);
    gc.releaseResources();
  }
);

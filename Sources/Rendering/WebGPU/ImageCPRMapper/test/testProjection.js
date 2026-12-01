import { it, expect } from 'vitest';
import testUtils from 'vtk.js/Sources/Testing/testUtils';

import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import vtkImageCPRMapper from 'vtk.js/Sources/Rendering/Core/ImageCPRMapper';
import { ProjectionMode } from 'vtk.js/Sources/Rendering/Core/ImageCPRMapper/Constants';
import vtkImageData from 'vtk.js/Sources/Common/DataModel/ImageData';
import vtkImageSlice from 'vtk.js/Sources/Rendering/Core/ImageSlice';
import vtkPolyData from 'vtk.js/Sources/Common/DataModel/PolyData';
import vtkRenderer from 'vtk.js/Sources/Rendering/Core/Renderer';
import vtkRenderWindow from 'vtk.js/Sources/Rendering/Core/RenderWindow';
import 'vtk.js/Sources/Rendering/Misc/RenderingAPIs';

const sideLen = 8;
const viewSize = 200;

async function readCenterRed(dataURL) {
  const image = new Image();
  image.src = dataURL;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  const center = Math.floor(image.width / 2);
  return context.getImageData(center, center, 1, 1).data[0];
}

// Same scene as the OpenGL projection test: a projected CPR of
// `valueAt(i, j, k)` along a straight centerline at x = 3.5,
// y = `centerlineY`, projecting along y. The color window is 10 wide around
// `colorLevel`, so the red channel is about 25.5 per unit of projected value.
async function renderProjectedValue(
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
  const container = gc.registerDOMElement(document.createElement('div'));
  document.body.appendChild(container);
  const renderWindow = gc.registerResource(vtkRenderWindow.newInstance());
  const renderer = gc.registerResource(vtkRenderer.newInstance());
  renderWindow.addRenderer(renderer);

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

  const view = gc.registerResource(renderWindow.newAPISpecificView('WebGPU'));
  view.setContainer(container);
  renderWindow.addView(view);
  view.setSize(viewSize, viewSize);

  const captured = view.captureNextImage();
  renderWindow.render();
  return readCenterRed(await captured);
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

it.skipIf(!__VTK_TEST_WEBGPU__).each(projectionModes)(
  'projects a constant value above 1 with %s',
  async (_name, mode) => {
    const gc = testUtils.createGarbageCollector();
    // MIN used to start from 1, so it never went above 1
    expectMidGray(
      await renderProjectedValue(gc, () => 5, { mode, slabThickness: 2 })
    );
    gc.releaseResources();
  }
);

it.skipIf(!__VTK_TEST_WEBGPU__).each(projectionModes)(
  'projects a constant value below 0 with %s',
  async (_name, mode) => {
    const gc = testUtils.createGarbageCollector();
    // MAX used to start from 0, so it never went below 0
    expectMidGray(
      await renderProjectedValue(gc, () => -5, {
        mode,
        slabThickness: 2,
        colorLevel: -5,
      })
    );
    gc.releaseResources();
  }
);

it.skipIf(!__VTK_TEST_WEBGPU__)(
  'averages only the samples inside the image',
  async () => {
    const gc = testUtils.createGarbageCollector();
    // Only the samples at y = 1, 3, 5, 7 are inside: they average 3.5,
    // while counting the outside ones as the edge texels gives about 2.3
    const red = await renderProjectedValue(gc, (_i, j) => j, {
      mode: ProjectionMode.AVERAGE,
      slabThickness: 16,
      centerlineY: 1,
    });
    expect(red).toBeGreaterThan(80);
    expect(red).toBeLessThan(100);
    gc.releaseResources();
  }
);

it.skipIf(!__VTK_TEST_WEBGPU__).each(projectionModes)(
  'uses the center value when no %s sample is inside the image',
  async (_name, mode) => {
    const gc = testUtils.createGarbageCollector();
    // Both samples are outside; the center, y = 1, reads 0.5
    const red = await renderProjectedValue(gc, (_i, j) => j, {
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

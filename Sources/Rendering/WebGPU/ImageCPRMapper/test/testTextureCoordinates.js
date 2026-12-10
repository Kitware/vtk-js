import { it, expect } from 'vitest';
import testUtils from 'vtk.js/Sources/Testing/testUtils';

import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import vtkImageCPRMapper from 'vtk.js/Sources/Rendering/Core/ImageCPRMapper';
import vtkImageData from 'vtk.js/Sources/Common/DataModel/ImageData';
import vtkImageSlice from 'vtk.js/Sources/Rendering/Core/ImageSlice';
import vtkPolyData from 'vtk.js/Sources/Common/DataModel/PolyData';
import vtkRenderer from 'vtk.js/Sources/Rendering/Core/Renderer';
import vtkRenderWindow from 'vtk.js/Sources/Rendering/Core/RenderWindow';
import 'vtk.js/Sources/Rendering/Misc/RenderingAPIs';

const viewSize = 200;

async function readCenterPixel(dataURL) {
  const image = new Image();
  image.src = dataURL;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  const center = Math.floor(image.width / 2);
  return context.getImageData(center, center, 1, 1).data;
}

// Same scene as the OpenGL test: a 2x2x2 image whose voxels read 1 at i = 0
// and 5 at i = 1, with the origin compensating for the extent start, so
// voxel i sits at world x = i whatever the extent.
function makeImage(extentStart) {
  const s = extentStart;
  const image = vtkImageData.newInstance();
  image.setExtent(s, s + 1, s, s + 1, s, s + 1);
  image.setOrigin(-s, -s, -s);
  image.getPointData().setScalars(
    vtkDataArray.newInstance({
      name: 'scalars',
      values: Float32Array.from([1, 5, 1, 5, 1, 5, 1, 5]),
    })
  );
  return image;
}

// Renders a CPR along z through world point (x, 0.5) and returns the center
// pixel. The color window maps 1 to black and 5 to white; points outside the
// image get a green background.
async function renderCenterPixel(gc, image, x) {
  const container = gc.registerDOMElement(document.createElement('div'));
  document.body.appendChild(container);
  const renderWindow = gc.registerResource(vtkRenderWindow.newInstance());
  const renderer = gc.registerResource(vtkRenderer.newInstance());
  renderWindow.addRenderer(renderer);

  const centerline = vtkPolyData.newInstance();
  centerline.getPoints().setData(Float32Array.from([x, 0.5, 0, x, 0.5, 1]), 3);
  centerline.getLines().setData(Uint16Array.from([2, 0, 1]));

  const mapper = gc.registerResource(vtkImageCPRMapper.newInstance());
  mapper.setUseUniformOrientation(true);
  mapper.setImageData(image);
  mapper.setCenterlineData(centerline);
  mapper.setWidth(3);
  mapper.setBackgroundColor(0, 1, 0, 1);

  const actor = gc.registerResource(vtkImageSlice.newInstance());
  actor.setMapper(mapper);
  actor.getProperty().setColorWindow(4);
  actor.getProperty().setColorLevel(3);
  renderer.addActor(actor);
  renderer.resetCamera();

  const view = gc.registerResource(renderWindow.newAPISpecificView('WebGPU'));
  view.setContainer(container);
  renderWindow.addView(view);
  view.setSize(viewSize, viewSize);

  const captured = view.captureNextImage();
  renderWindow.render();
  return readCenterPixel(await captured);
}

it.skipIf(!__VTK_TEST_WEBGPU__).each([0, 10])(
  'samples the voxel center with extent start %i',
  async (extentStart) => {
    const gc = testUtils.createGarbageCollector();
    // The centerline goes through the center of voxel i = 1 (value 5). A
    // half voxel shift mixes in the value 1, and an ignored extent start
    // puts the point outside the image (the background).
    const [red, green] = await renderCenterPixel(gc, makeImage(extentStart), 1);
    expect(red).toBeGreaterThan(250);
    expect(green).toBeGreaterThan(250);
    gc.releaseResources();
  }
);

it.skipIf(!__VTK_TEST_WEBGPU__)(
  'draws the image up to half a voxel past the first voxel',
  async () => {
    const gc = testUtils.createGarbageCollector();
    // x = -0.4 is inside the cell of voxel i = 0 (value 1), so it draws
    // black, not the background
    const [red, green] = await renderCenterPixel(gc, makeImage(0), -0.4);
    expect(red).toBeLessThan(5);
    expect(green).toBeLessThan(5);
    gc.releaseResources();
  }
);

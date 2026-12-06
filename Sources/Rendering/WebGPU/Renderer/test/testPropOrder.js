import { it, expect } from 'vitest';

import testUtils from 'vtk.js/Sources/Testing/testUtils';
import vtkActor from 'vtk.js/Sources/Rendering/Core/Actor';
import vtkMapper from 'vtk.js/Sources/Rendering/Core/Mapper';
import vtkPlaneSource from 'vtk.js/Sources/Filters/Sources/PlaneSource';
import vtkRenderer from 'vtk.js/Sources/Rendering/Core/Renderer';
import vtkRenderWindow from 'vtk.js/Sources/Rendering/Core/RenderWindow';
import 'vtk.js/Sources/Rendering/Misc/RenderingAPIs';

async function centerPixel(dataURL) {
  const { data, width, height } = await testUtils.getImageDataFromURI(dataURL);
  const i = 4 * (Math.floor(height / 2) * width + Math.floor(width / 2));
  return Array.from(data.slice(i, i + 3));
}

function createQuadActor(gc, polyData, color) {
  const mapper = gc.registerResource(vtkMapper.newInstance());
  mapper.setInputData(polyData);
  const actor = gc.registerResource(vtkActor.newInstance());
  actor.setMapper(mapper);
  actor.getProperty().setColor(...color);
  actor.getProperty().setAmbient(1);
  actor.getProperty().setDiffuse(0);
  return actor;
}

it.skipIf(!__VTK_TEST_WEBGPU__)(
  'Test WebGPU draws props in renderer order after a prop is re-added',
  async () => {
    const gc = testUtils.createGarbageCollector();

    const container = document.querySelector('body');
    const renderWindowContainer = gc.registerDOMElement(
      document.createElement('div')
    );
    container.appendChild(renderWindowContainer);

    const renderWindow = gc.registerResource(vtkRenderWindow.newInstance());
    const renderer = gc.registerResource(vtkRenderer.newInstance());
    renderWindow.addRenderer(renderer);
    renderer.setBackground(0, 0, 0);

    // Both actors draw the same quad, so their depths are identical and the
    // opaque pass (greater-equal depth test) keeps the prop drawn last.
    const plane = gc.registerResource(vtkPlaneSource.newInstance());
    plane.update();
    const quad = plane.getOutputData();
    const red = createQuadActor(gc, quad, [1, 0, 0]);
    const blue = createQuadActor(gc, quad, [0, 0, 1]);
    renderer.addActor(red);
    renderer.addActor(blue);
    renderer.resetCamera();

    const view = gc.registerResource(renderWindow.newAPISpecificView('WebGPU'));
    view.setContainer(renderWindowContainer);
    renderWindow.addView(view);
    view.setSize(64, 64);

    try {
      const firstCapture = view.captureNextImage();
      renderWindow.render();
      expect(
        await centerPixel(await firstCapture),
        'blue was added last'
      ).toEqual([0, 0, 255]);

      // No render in between, so red keeps its existing view node.
      renderer.removeActor(red);
      renderer.addActor(red);
      const secondCapture = view.captureNextImage();
      renderWindow.render();
      expect(
        await centerPixel(await secondCapture),
        'red was re-added last'
      ).toEqual([255, 0, 0]);
    } finally {
      gc.releaseResources();
    }
  }
);

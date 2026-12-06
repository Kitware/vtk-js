import { expect, it } from 'vitest';

import 'vtk.js/Sources/Rendering/WebGPU/Profiles/Geometry';
import vtkPlaneSource from 'vtk.js/Sources/Filters/Sources/PlaneSource';
import vtkActor from 'vtk.js/Sources/Rendering/Core/Actor';
import vtkLight from 'vtk.js/Sources/Rendering/Core/Light';
import vtkMapper from 'vtk.js/Sources/Rendering/Core/Mapper';
import vtkRenderer from 'vtk.js/Sources/Rendering/Core/Renderer';
import vtkRenderWindow from 'vtk.js/Sources/Rendering/Core/RenderWindow';
import testUtils from 'vtk.js/Sources/Testing/testUtils';

const SIZE = 32;

const RED = [255, 0, 0];
const GREEN = [0, 255, 0];
const YELLOW = [255, 255, 0];

// A white diffuse plane facing a parallel camera, with a function that
// renders a frame and returns the RGB at the center of the view.
async function createScene(gc) {
  const renderWindow = gc.registerResource(vtkRenderWindow.newInstance());
  const renderer = gc.registerResource(
    vtkRenderer.newInstance({ background: [0, 0, 1] })
  );
  renderWindow.addRenderer(renderer);
  const view = gc.registerResource(renderWindow.newAPISpecificView('WebGPU'));
  view.setContainer(testUtils.createRenderContainer(gc, SIZE));
  renderWindow.addView(view);
  view.setSize(SIZE, SIZE);
  await new Promise((resolve) => {
    const ready = view.onInitialized(() => {
      ready.unsubscribe();
      resolve();
    });
    view.initialize();
  });

  const source = gc.registerResource(
    vtkPlaneSource.newInstance({
      origin: [-2, -2, 0],
      point1: [2, -2, 0],
      point2: [-2, 2, 0],
    })
  );
  const mapper = gc.registerResource(vtkMapper.newInstance());
  mapper.setInputConnection(source.getOutputPort());
  const actor = gc.registerResource(vtkActor.newInstance());
  actor.setMapper(mapper);
  const property = actor.getProperty();
  property.setColor(1, 1, 1);
  property.setAmbient(0);
  property.setDiffuse(1);
  property.setSpecular(0);
  renderer.addActor(actor);

  const camera = renderer.getActiveCamera();
  camera.setParallelProjection(true);
  camera.setParallelScale(1);
  camera.setFocalPoint(0, 0, 0);
  camera.setPosition(0, 0, 4);
  camera.setClippingRange(1, 8);

  const centerRGB = async () => {
    const image = view.captureNextImage();
    renderWindow.render();
    const { data, width, height } = await testUtils.getImageDataFromURI(
      await image
    );
    const at = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4;
    return Array.from(data.subarray(at, at + 3));
  };
  return { renderer, centerRGB };
}

// A light in front of the plane, shining straight at it
function createLight(rgb) {
  const light = vtkLight.newInstance();
  light.setLightTypeToSceneLight();
  light.setPosition(0, 0, 4);
  light.setFocalPoint(0, 0, 0);
  light.setColor(...rgb.map((c) => c / 255));
  return light;
}

async function expectCenter(scene, expected) {
  const actual = await scene.centerRGB();
  expected.forEach((channel, i) => {
    expect(
      Math.abs(actual[i] - channel),
      `${actual} expected ${expected}`
    ).toBeLessThanOrEqual(4);
  });
}

it.skipIf(!__VTK_TEST_WEBGPU__)(
  'WebGPU meshes follow edited, added and removed lights',
  async () => {
    const gc = testUtils.createGarbageCollector();
    try {
      const scene = await createScene(gc);
      const first = createLight(RED);
      scene.renderer.addLight(first);
      await expectCenter(scene, RED);

      first.setColor(0, 1, 0);
      await expectCenter(scene, GREEN);

      const second = createLight(RED);
      scene.renderer.addLight(second);
      await expectCenter(scene, YELLOW);

      scene.renderer.removeLight(first);
      await expectCenter(scene, RED);
    } finally {
      gc.releaseResources();
    }
  }
);

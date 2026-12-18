import { expect, it } from 'vitest';

import 'vtk.js/Sources/Rendering/WebGPU/Profiles/Geometry';
import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import vtkImageData from 'vtk.js/Sources/Common/DataModel/ImageData';
import vtkPlaneSource from 'vtk.js/Sources/Filters/Sources/PlaneSource';
import vtkActor from 'vtk.js/Sources/Rendering/Core/Actor';
import vtkMapper from 'vtk.js/Sources/Rendering/Core/Mapper';
import vtkRenderer from 'vtk.js/Sources/Rendering/Core/Renderer';
import vtkRenderWindow from 'vtk.js/Sources/Rendering/Core/RenderWindow';
import vtkTexture from 'vtk.js/Sources/Rendering/Core/Texture';
import testUtils from 'vtk.js/Sources/Testing/testUtils';

const SIZE = 32;
const WHITE = [255, 255, 255, 255];
const BLACK = [0, 0, 0, 255];

// A displacement texture of one component, where every texel is the given
// height in [0, 1].
function makeDisplacementTexture(gc, [width, height, depth], heightValue) {
  const image = gc.registerResource(vtkImageData.newInstance());
  image.setDimensions(width, height, depth);
  image.getPointData().setScalars(
    vtkDataArray.newInstance({
      numberOfComponents: 1,
      values: new Uint8Array(width * height * depth).fill(
        Math.round(heightValue * 255)
      ),
    })
  );
  const texture = gc.registerResource(
    vtkTexture.newInstance({ interpolate: false })
  );
  texture.setInputData(image);
  return texture;
}

// A white unit plane at z = 0 that faces a perspective camera at z = 4, with
// the given displacement texture and a displacement factor of 2. Displaced by
// a height of one, the plane moves to z = 2, halfway to the camera, and grows
// to fill most of the view. Not displaced, it covers only the middle half of
// the view. Returns the colors at the view center and at four points that
// only the displaced plane covers. The render must not give a WebGPU
// validation error.
async function renderDisplacedPlane(
  gc,
  displacementTexture,
  { oneComponentTCoords = false } = {}
) {
  const renderWindow = gc.registerResource(vtkRenderWindow.newInstance());
  const renderer = gc.registerResource(
    vtkRenderer.newInstance({ background: [0, 0, 0] })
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
      origin: [-0.5, -0.5, 0],
      point1: [0.5, -0.5, 0],
      point2: [-0.5, 0.5, 0],
    })
  );
  source.update();
  const plane = source.getOutputData();
  if (oneComponentTCoords) {
    // The points of the plane run along point1, then along point2.
    plane.getPointData().setTCoords(
      vtkDataArray.newInstance({
        name: 'TCoords',
        numberOfComponents: 1,
        values: new Float32Array([0, 1, 0, 1]),
      })
    );
  }
  const mapper = gc.registerResource(vtkMapper.newInstance());
  mapper.setInputData(plane);
  const actor = gc.registerResource(vtkActor.newInstance());
  actor.setMapper(mapper);
  actor.getProperty().setLighting(false);
  actor.getProperty().setDisplacementTexture(displacementTexture);
  actor.getProperty().setDisplacementFactor(2);
  renderer.addActor(actor);

  const camera = renderer.getActiveCamera();
  camera.setFocalPoint(0, 0, 0);
  camera.setPosition(0, 0, 4);
  camera.setViewUp(0, 1, 0);
  camera.setViewAngle(30);
  camera.setClippingRange(1, 8);

  const device = view.getDevice().getHandle();
  device.pushErrorScope('validation');
  const image = view.captureNextImage();
  renderWindow.render();
  const { data, width } = await testUtils.getImageDataFromURI(await image);
  const error = await device.popErrorScope();
  expect(error?.message, 'no WebGPU validation error').toBeUndefined();

  const colorAt = (column, row) => {
    const offset = (row * width + column) * 4;
    return Array.from(data.subarray(offset, offset + 4));
  };
  const middle = SIZE / 2;
  const near = 6;
  const far = SIZE - 1 - near;
  return {
    center: colorAt(middle, middle),
    left: colorAt(near, middle),
    right: colorAt(far, middle),
    top: colorAt(middle, near),
    bottom: colorAt(middle, far),
  };
}

const DISPLACED = {
  center: WHITE,
  left: WHITE,
  right: WHITE,
  top: WHITE,
  bottom: WHITE,
};

const NOT_DISPLACED = {
  center: WHITE,
  left: BLACK,
  right: BLACK,
  top: BLACK,
  bottom: BLACK,
};

it.skipIf(!__VTK_TEST_WEBGPU__)(
  'WebGPU meshes stay in place without a displacement texture',
  async () => {
    const gc = testUtils.createGarbageCollector();
    try {
      expect(await renderDisplacedPlane(gc, null)).toEqual(NOT_DISPLACED);
    } finally {
      gc.releaseResources();
    }
  }
);

it.skipIf(!__VTK_TEST_WEBGPU__)(
  'WebGPU meshes are displaced by a texture from image data',
  async () => {
    const gc = testUtils.createGarbageCollector();
    try {
      const colors = await renderDisplacedPlane(
        gc,
        makeDisplacementTexture(gc, [2, 2, 1], 1)
      );
      expect(colors).toEqual(DISPLACED);
    } finally {
      gc.releaseResources();
    }
  }
);

it.skipIf(!__VTK_TEST_WEBGPU__)(
  'WebGPU meshes are displaced by a texture with one row',
  async () => {
    const gc = testUtils.createGarbageCollector();
    try {
      const colors = await renderDisplacedPlane(
        gc,
        makeDisplacementTexture(gc, [2, 1, 1], 1)
      );
      expect(colors).toEqual(DISPLACED);
    } finally {
      gc.releaseResources();
    }
  }
);

it.skipIf(!__VTK_TEST_WEBGPU__)(
  'WebGPU meshes are displaced through texture coordinates with one component',
  async () => {
    const gc = testUtils.createGarbageCollector();
    try {
      const colors = await renderDisplacedPlane(
        gc,
        makeDisplacementTexture(gc, [2, 1, 1], 1),
        { oneComponentTCoords: true }
      );
      expect(colors).toEqual(DISPLACED);
    } finally {
      gc.releaseResources();
    }
  }
);

it.skipIf(!__VTK_TEST_WEBGPU__)(
  'WebGPU meshes stay in place with a volume displacement texture of one row and one column',
  async () => {
    const gc = testUtils.createGarbageCollector();
    try {
      const colors = await renderDisplacedPlane(
        gc,
        makeDisplacementTexture(gc, [1, 1, 2], 1),
        { oneComponentTCoords: true }
      );
      expect(colors).toEqual(NOT_DISPLACED);
    } finally {
      gc.releaseResources();
    }
  }
);

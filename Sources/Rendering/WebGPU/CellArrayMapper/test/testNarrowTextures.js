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
const RED = [255, 0, 0, 255];
const BLUE = [0, 0, 255, 255];
const GREEN = [0, 255, 0, 255];
const WHITE = [255, 255, 255, 255];
// The plane drawn in the actor color, without its texture.
const UNTEXTURED = {
  topLeft: WHITE,
  topRight: WHITE,
  bottomLeft: WHITE,
  bottomRight: WHITE,
};

function makeTexture(gc, width, height, texels, depth = 1) {
  const image = gc.registerResource(vtkImageData.newInstance());
  image.setDimensions(width, height, depth);
  image.getPointData().setScalars(
    vtkDataArray.newInstance({
      numberOfComponents: 4,
      values: new Uint8Array(texels.flat()),
    })
  );
  const texture = gc.registerResource(
    vtkTexture.newInstance({ interpolate: false })
  );
  texture.setInputData(image);
  return texture;
}

// A plane with two-component texture coordinates that fills the view, with the
// given texture, and the colors at the centers of the four view quadrants.
// Unless allowValidationError is set, the render must not give a WebGPU
// validation error.
async function renderTexturedPlane(
  gc,
  texture,
  { allowValidationError = false } = {}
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
      origin: [-2, -2, 0],
      point1: [2, -2, 0],
      point2: [-2, 2, 0],
    })
  );
  const mapper = gc.registerResource(vtkMapper.newInstance());
  mapper.setInputConnection(source.getOutputPort());
  const actor = gc.registerResource(vtkActor.newInstance());
  actor.setMapper(mapper);
  actor.getProperty().setLighting(false);
  actor.addTexture(texture);
  renderer.addActor(actor);

  const camera = renderer.getActiveCamera();
  camera.setParallelProjection(true);
  camera.setParallelScale(1);
  camera.setFocalPoint(0, 0, 0);
  camera.setPosition(0, 0, 4);
  camera.setClippingRange(1, 8);

  const device = view.getDevice().getHandle();
  device.pushErrorScope('validation');
  const image = view.captureNextImage();
  renderWindow.render();
  const { data, width } = await testUtils.getImageDataFromURI(await image);
  const error = await device.popErrorScope();
  if (!allowValidationError) {
    expect(error?.message, 'no WebGPU validation error').toBeUndefined();
  }

  const colorAt = (column, row) => {
    const offset = (row * width + column) * 4;
    return Array.from(data.subarray(offset, offset + 4));
  };
  const near = SIZE / 4;
  const far = (3 * SIZE) / 4;
  return {
    topLeft: colorAt(near, near),
    topRight: colorAt(far, near),
    bottomLeft: colorAt(near, far),
    bottomRight: colorAt(far, far),
  };
}

it.skipIf(!__VTK_TEST_WEBGPU__)(
  'WebGPU meshes sample a texture with one row',
  async () => {
    const gc = testUtils.createGarbageCollector();
    try {
      const colors = await renderTexturedPlane(
        gc,
        makeTexture(gc, 2, 1, [RED, BLUE])
      );
      expect(colors).toEqual({
        topLeft: RED,
        topRight: BLUE,
        bottomLeft: RED,
        bottomRight: BLUE,
      });
    } finally {
      gc.releaseResources();
    }
  }
);

it.skipIf(!__VTK_TEST_WEBGPU__)(
  'WebGPU meshes sample a texture with one column',
  async () => {
    const gc = testUtils.createGarbageCollector();
    try {
      const colors = await renderTexturedPlane(
        gc,
        makeTexture(gc, 1, 2, [RED, BLUE])
      );
      expect(colors).toEqual({
        topLeft: BLUE,
        topRight: BLUE,
        bottomLeft: RED,
        bottomRight: RED,
      });
    } finally {
      gc.releaseResources();
    }
  }
);

it.skipIf(!__VTK_TEST_WEBGPU__)(
  'WebGPU meshes sample a texture with one texel',
  async () => {
    const gc = testUtils.createGarbageCollector();
    try {
      const colors = await renderTexturedPlane(
        gc,
        makeTexture(gc, 1, 1, [GREEN])
      );
      expect(colors).toEqual({
        topLeft: GREEN,
        topRight: GREEN,
        bottomLeft: GREEN,
        bottomRight: GREEN,
      });
    } finally {
      gc.releaseResources();
    }
  }
);

it.skipIf(!__VTK_TEST_WEBGPU__)(
  'WebGPU meshes keep their color with a volume texture of one row and one column',
  async () => {
    const gc = testUtils.createGarbageCollector();
    try {
      const colors = await renderTexturedPlane(
        gc,
        makeTexture(gc, 1, 1, [RED, BLUE], 2)
      );
      expect(colors).toEqual(UNTEXTURED);
    } finally {
      gc.releaseResources();
    }
  }
);

it.skipIf(!__VTK_TEST_WEBGPU__)(
  'WebGPU meshes keep their color with a texture too large for the device',
  async () => {
    const gc = testUtils.createGarbageCollector();
    try {
      // The device limits are at most the adapter limits. The texture
      // manager still makes a GPU texture of that size, which WebGPU marks
      // as not valid with a validation error, but the mapper does not bind
      // it, and the actor draws in its own color.
      const adapter = await navigator.gpu.requestAdapter();
      const width = adapter.limits.maxTextureDimension2D + 1;
      const colors = await renderTexturedPlane(
        gc,
        makeTexture(gc, width, 1, new Array(width).fill(RED)),
        { allowValidationError: true }
      );
      expect(colors).toEqual(UNTEXTURED);
    } finally {
      gc.releaseResources();
    }
  }
);

it.skipIf(!__VTK_TEST_WEBGPU__)(
  'WebGPU meshes keep their color with a texture that has no source',
  async () => {
    const gc = testUtils.createGarbageCollector();
    try {
      const colors = await renderTexturedPlane(
        gc,
        gc.registerResource(vtkTexture.newInstance())
      );
      expect(colors).toEqual(UNTEXTURED);
    } finally {
      gc.releaseResources();
    }
  }
);

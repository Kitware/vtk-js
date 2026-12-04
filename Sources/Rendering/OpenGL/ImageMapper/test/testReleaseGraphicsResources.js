import { it, expect, vi } from 'vitest';
import macro from 'vtk.js/Sources/macros';
import testUtils from 'vtk.js/Sources/Testing/testUtils';
import {
  createTrackedRenderView,
  expectSameImageAfterRelease,
} from 'vtk.js/Sources/Testing/renderTestUtils';

import vtkColorTransferFunction from 'vtk.js/Sources/Rendering/Core/ColorTransferFunction';
import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import vtkImageData from 'vtk.js/Sources/Common/DataModel/ImageData';
import vtkImageMapper from 'vtk.js/Sources/Rendering/Core/ImageMapper';
import vtkImageSlice from 'vtk.js/Sources/Rendering/Core/ImageSlice';
import vtkOpenGLImageMapper from 'vtk.js/Sources/Rendering/OpenGL/ImageMapper';
import vtkPiecewiseFunction from 'vtk.js/Sources/Common/DataModel/PiecewiseFunction';
import { SlicingMode } from 'vtk.js/Sources/Rendering/Core/ImageMapper/Constants';
import { registerOverride } from 'vtk.js/Sources/Rendering/OpenGL/ViewNodeFactory';

const sliceCount = 16;

// An image mapper whose OpenGL view node counts its buffer object builds and
// shows the handles of its default lookup textures
let bufferObjectBuilds = 0;
const newCountingImageMapper = macro.newInstance(
  (publicAPI, model, initialValues) => {
    vtkImageMapper.extend(publicAPI, model, initialValues);
    model.classHierarchy.push('vtkCountingImageMapper');
  }
);
registerOverride(
  'vtkCountingImageMapper',
  macro.newInstance((publicAPI, model, initialValues) => {
    vtkOpenGLImageMapper.extend(publicAPI, model, initialValues);
    const { buildBufferObjects } = publicAPI;
    publicAPI.buildBufferObjects = (ren, actor) => {
      bufferObjectBuilds += 1;
      buildBufferObjects(ren, actor);
    };
    publicAPI.getDefaultTextureHandles = () => ({
      color: model._defaultColorTexture?.oglObject.getHandle(),
      opacity: model._defaultPwfTexture?.oglObject.getHandle(),
    });
  })
);

// The property has no transfer functions, so the mapper draws with its default
// grayscale ramp and fully opaque lookup textures.
function renderImageSlice(gc) {
  const tracked = createTrackedRenderView(gc);

  const imageData = vtkImageData.newInstance();
  imageData.setDimensions(32, 32, sliceCount);
  imageData.getPointData().setScalars(
    vtkDataArray.newInstance({
      name: 'scalars',
      values: Uint16Array.from(
        { length: 32 * 32 * sliceCount },
        (_, i) => i % 4096
      ),
    })
  );

  const mapper = gc.registerResource(newCountingImageMapper());
  mapper.setInputData(imageData);
  mapper.setSlicingMode(SlicingMode.K);
  const actor = gc.registerResource(vtkImageSlice.newInstance());
  actor.setMapper(mapper);

  tracked.renderer.addActor(actor);
  tracked.renderer.resetCamera();
  tracked.renderWindow.render();
  return { ...tracked, actor, mapper };
}

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'rebuilds once after a property change instead of on every render',
  () => {
    const gc = testUtils.createGarbageCollector();
    const { tracker, renderWindow, actor } = renderImageSlice(gc);
    const objectsAfterFirstRender = tracker.count();
    const buildsAfterFirstRender = bufferObjectBuilds;

    actor.getProperty().setColorWindow(1000);
    actor.getProperty().setColorLevel(500);
    for (let i = 0; i < 20; ++i) {
      renderWindow.render();
    }
    expect(bufferObjectBuilds - buildsAfterFirstRender).toBe(1);
    expect(tracker.count()).toBe(objectsAfterFirstRender);

    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'reuses its default lookup textures across slice and interpolation changes',
  () => {
    const gc = testUtils.createGarbageCollector();
    const { tracker, renderWindow, view, actor, mapper } = renderImageSlice(gc);
    const objectsAfterFirstRender = tracker.count();
    const node = view.getViewNodeFor(mapper);
    const handles = node.getDefaultTextureHandles();
    expect(handles.color).toBeTruthy();
    expect(handles.opacity).toBeTruthy();

    for (let slice = 1; slice < sliceCount; ++slice) {
      mapper.setSlice(slice);
      renderWindow.render();
      expect(node.getDefaultTextureHandles()).toEqual(handles);
    }
    expect(tracker.count()).toBe(objectsAfterFirstRender);

    // a new interpolation type replaces the color texture
    actor.getProperty().setInterpolationTypeToNearest();
    renderWindow.render();
    actor.getProperty().setInterpolationTypeToLinear();
    renderWindow.render();
    expect(tracker.count()).toBe(objectsAfterFirstRender);

    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'replaces a default lookup texture when its width changes, freeing the old one',
  () => {
    const gc = testUtils.createGarbageCollector();
    const { tracker, renderWindow, view, mapper } = renderImageSlice(gc);
    const objectsAfterFirstRender = tracker.count();
    const node = view.getViewNodeFor(mapper);
    const first = node.getDefaultTextureHandles();

    mapper.setColorTextureWidth(512);
    renderWindow.render();
    const afterColor = node.getDefaultTextureHandles();
    expect(afterColor.color).toBeTruthy();
    expect(afterColor.color).not.toBe(first.color);
    expect(afterColor.opacity).toBe(first.opacity);
    expect(tracker.count()).toBe(objectsAfterFirstRender);

    mapper.setOpacityTextureWidth(512);
    renderWindow.render();
    const afterOpacity = node.getDefaultTextureHandles();
    expect(afterOpacity.opacity).toBeTruthy();
    expect(afterOpacity.opacity).not.toBe(first.opacity);
    expect(afterOpacity.color).toBe(afterColor.color);
    expect(tracker.count()).toBe(objectsAfterFirstRender);

    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'frees its default lookup textures when the slice leaves the scene',
  () => {
    const gc = testUtils.createGarbageCollector();
    const { tracker, renderer, renderWindow, actor } = renderImageSlice(gc);
    const objectsInScene = tracker.count();

    renderer.removeActor(actor);
    renderWindow.render();
    // at least the scalar, color and opacity textures
    expect(objectsInScene - tracker.count()).toBeGreaterThanOrEqual(3);

    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'leaves the scene without throwing when it never drew',
  () => {
    const gc = testUtils.createGarbageCollector();
    const { renderer, renderWindow } = createTrackedRenderView(gc);

    // Without input the mapper stops before it creates its image texture
    const actor = gc.registerResource(vtkImageSlice.newInstance());
    actor.setMapper(gc.registerResource(vtkImageMapper.newInstance()));
    renderer.addActor(actor);
    renderWindow.render();

    renderer.removeActor(actor);
    expect(() => renderWindow.render()).not.toThrow();

    gc.releaseResources();
  }
);

function createImageSlice(gc) {
  const mapper = gc.registerResource(vtkImageMapper.newInstance());
  mapper.setInputData(testUtils.createImage([8, 8, 8], [1, 1, 1]));
  const slice = gc.registerResource(vtkImageSlice.newInstance());
  slice.setMapper(mapper);
  return slice;
}

function createColorTransferFunction(gc) {
  const colorTransferFunction = gc.registerResource(
    vtkColorTransferFunction.newInstance()
  );
  colorTransferFunction.addRGBPoint(0, 0, 0, 1);
  colorTransferFunction.addRGBPoint(255, 1, 0, 0);
  return colorTransferFunction;
}

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'releases resources when a slice is removed',
  ({ onTestFinished }) => {
    const gc = testUtils.createGarbageCollector();
    onTestFinished(() => gc.releaseResources());
    const { tracker, renderer, renderWindow, emptySceneObjects } =
      createTrackedRenderView(gc);

    const slice = createImageSlice(gc);
    slice.getProperty().setRGBTransferFunction(createColorTransferFunction(gc));
    renderer.addActor(slice);
    renderer.resetCamera();
    renderWindow.render();
    expect(tracker.count()).toBeGreaterThan(emptySceneObjects);

    renderer.removeActor(slice);
    renderWindow.render();
    expect(tracker.count()).toBe(emptySceneObjects);
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'keeps drawing a shared lookup texture after the slice that built it is removed',
  async ({ onTestFinished }) => {
    const gc = testUtils.createGarbageCollector();
    onTestFinished(() => gc.releaseResources());
    const { renderer, renderWindow, view } = createTrackedRenderView(gc);

    const colorTransferFunction = createColorTransferFunction(gc);
    const [builder, sharer] = [createImageSlice(gc), createImageSlice(gc)];
    [builder, sharer].forEach((slice) =>
      slice.getProperty().setRGBTransferFunction(colorTransferFunction)
    );
    renderer.addActor(builder);
    renderer.resetCamera();
    const builderAlone = view.captureNextImage();
    renderWindow.render();

    // The second slice finds the color texture already built and draws with it.
    renderer.addActor(sharer);
    renderWindow.render();

    const createTexture = vi.spyOn(view.getContext(), 'createTexture');
    onTestFinished(() => createTexture.mockRestore());
    renderer.removeActor(builder);
    const sharerAlone = view.captureNextImage();
    renderWindow.render();
    expect(createTexture).not.toHaveBeenCalled();
    expect(await sharerAlone).toBe(await builderAlone);
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'retains shared lookup textures until their last user leaves',
  ({ onTestFinished }) => {
    const gc = testUtils.createGarbageCollector();
    onTestFinished(() => gc.releaseResources());
    const { tracker, renderer, renderWindow } = createTrackedRenderView(gc);

    const colorTransferFunction = createColorTransferFunction(gc);
    // Keep opacity shared to isolate color texture ownership.
    const opacityFunction = gc.registerResource(
      vtkPiecewiseFunction.newInstance()
    );
    opacityFunction.addPoint(0, 0.5);
    opacityFunction.addPoint(255, 1);
    const [first, second] = [createImageSlice(gc), createImageSlice(gc)];
    [first, second].forEach((slice) => {
      slice.getProperty().setRGBTransferFunction(colorTransferFunction);
      slice.getProperty().setPiecewiseFunction(opacityFunction);
      renderer.addActor(slice);
    });
    renderer.resetCamera();
    renderWindow.render();

    // A hidden slice cannot recreate a prematurely freed texture.
    second.setVisibility(false);
    first.getProperty().setRGBTransferFunction(null);
    renderWindow.render();
    const objectsWithOneUser = tracker.count();

    second.setVisibility(true);
    renderWindow.render();
    expect(tracker.count()).toBe(objectsWithOneUser);

    second.getProperty().setRGBTransferFunction(null);
    renderWindow.render();
    expect(tracker.count()).toBe(objectsWithOneUser);
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'recreates shared and default textures after release',
  () =>
    expectSameImageAfterRelease((gc) => {
      const slice = createImageSlice(gc);
      slice
        .getProperty()
        .setRGBTransferFunction(createColorTransferFunction(gc));
      return slice;
    })
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'removes a slice with no input',
  ({ onTestFinished }) => {
    const gc = testUtils.createGarbageCollector();
    onTestFinished(() => gc.releaseResources());
    const { tracker, renderer, renderWindow, emptySceneObjects } =
      createTrackedRenderView(gc);

    const slice = gc.registerResource(vtkImageSlice.newInstance());
    slice.setMapper(gc.registerResource(vtkImageMapper.newInstance()));
    renderer.addActor(slice);
    renderWindow.render();

    renderer.removeActor(slice);
    renderWindow.render();
    expect(tracker.count()).toBe(emptySceneObjects);
  }
);

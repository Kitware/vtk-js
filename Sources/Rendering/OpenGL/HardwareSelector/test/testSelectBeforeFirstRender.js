import { it, expect } from 'vitest';
import testUtils from 'vtk.js/Sources/Testing/testUtils';

import 'vtk.js/Sources/Rendering/Misc/RenderingAPIs';
import vtkActor from 'vtk.js/Sources/Rendering/Core/Actor';
import vtkMapper from 'vtk.js/Sources/Rendering/Core/Mapper';
import vtkRenderWindow from 'vtk.js/Sources/Rendering/Core/RenderWindow';
import vtkRenderer from 'vtk.js/Sources/Rendering/Core/Renderer';
import vtkSphereSource from 'vtk.js/Sources/Filters/Sources/SphereSource';
import vtkOpenGLRenderWindow from 'vtk.js/Sources/Rendering/OpenGL/RenderWindow';
import { FieldAssociations } from 'vtk.js/Sources/Common/DataModel/DataSet/Constants';

// A child view reaches the root's context and builds its renderer nodes only
// in its first render, while the root has long been drawing.
it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'selects nothing in a child view that has not rendered yet',
  async () => {
    const gc = testUtils.createGarbageCollector();
    const rootRenderWindow = gc.registerResource(vtkRenderWindow.newInstance());
    const rootView = gc.registerResource(vtkOpenGLRenderWindow.newInstance());
    rootRenderWindow.addView(rootView);
    rootView.initialize();

    const childRenderWindow = vtkRenderWindow.newInstance();
    rootRenderWindow.addRenderWindow(childRenderWindow);
    const childView = rootView.addMissingNode(childRenderWindow);
    childRenderWindow.addView(childView);
    childView.setContainer(testUtils.createRenderContainer(gc));
    childView.setSize(100, 100);

    const renderer = gc.registerResource(vtkRenderer.newInstance());
    childRenderWindow.addRenderer(renderer);
    const sphere = gc.registerResource(vtkSphereSource.newInstance());
    const mapper = gc.registerResource(vtkMapper.newInstance());
    mapper.setInputConnection(sphere.getOutputPort());
    const actor = gc.registerResource(vtkActor.newInstance());
    actor.setMapper(mapper);
    renderer.addActor(actor);
    renderer.resetCamera();

    const selector = gc.registerResource(childView.createSelector());
    selector.setFieldAssociation(FieldAssociations.FIELD_ASSOCIATION_CELLS);

    await expect(
      selector.selectAsync(renderer, 50, 50, 50, 50)
    ).resolves.toEqual([]);

    childView.traverseAllPasses();
    const selection = await selector.selectAsync(renderer, 50, 50, 50, 50);
    expect(selection[0].getProperties().prop).toBe(actor);

    gc.releaseResources();
  }
);

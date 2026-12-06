import { it, expect } from 'vitest';
import testUtils from 'vtk.js/Sources/Testing/testUtils';

import 'vtk.js/Sources/Rendering/Misc/RenderingAPIs';
import vtkActor from 'vtk.js/Sources/Rendering/Core/Actor';
import vtkMapper from 'vtk.js/Sources/Rendering/Core/Mapper';
import vtkRenderer from 'vtk.js/Sources/Rendering/Core/Renderer';
import vtkRenderWindow from 'vtk.js/Sources/Rendering/Core/RenderWindow';
import vtkSphereSource from 'vtk.js/Sources/Filters/Sources/SphereSource';

it.skipIf(!__VTK_TEST_WEBGPU__)(
  'Test WebGPU pipelines with identical shader code share shader modules',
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
    renderer.setBackground(0.32, 0.34, 0.43);

    const sphereSource = gc.registerResource(
      vtkSphereSource.newInstance({ thetaResolution: 32, phiResolution: 32 })
    );
    const mapper = gc.registerResource(vtkMapper.newInstance());
    mapper.setInputConnection(sphereSource.getOutputPort());
    const actor = gc.registerResource(vtkActor.newInstance());
    actor.setMapper(mapper);
    renderer.addActor(actor);

    const apiView = gc.registerResource(
      renderWindow.newAPISpecificView('WebGPU')
    );
    apiView.setContainer(renderWindowContainer);
    renderWindow.addView(apiView);
    apiView.setSize(200, 200);
    renderer.resetCamera();

    const configuration = apiView.getWebGPUConfiguration();
    if (!(await configuration.initialize())) {
      return;
    }
    const device = configuration.getDevice();
    const createdCode = [];
    const createShaderModule = device.createShaderModule.bind(device);
    device.createShaderModule = (descriptor) => {
      createdCode.push(descriptor.code);
      return createShaderModule(descriptor);
    };

    const capture = () => {
      const promise = apiView.captureNextImage();
      renderWindow.render();
      return promise;
    };

    try {
      const firstImage = await capture();
      expect(createdCode.length).toBeGreaterThan(0);

      // Culling back faces of a closed opaque sphere changes the pipeline but
      // neither the shader code nor the image.
      actor.getProperty().setBackfaceCulling(true);
      const culledImage = await capture();

      expect(culledImage).toBe(firstImage);
      expect(createdCode.length).toBe(new Set(createdCode).size);
    } finally {
      delete device.createShaderModule;
      gc.releaseResources();
    }
  }
);

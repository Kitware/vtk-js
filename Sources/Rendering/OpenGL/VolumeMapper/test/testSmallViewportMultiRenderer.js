import { it, expect } from 'vitest';
import testUtils from 'vtk.js/Sources/Testing/testUtils';

import 'vtk.js/Sources/Rendering/Misc/RenderingAPIs';
import vtkColorTransferFunction from 'vtk.js/Sources/Rendering/Core/ColorTransferFunction';
import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import vtkImageData from 'vtk.js/Sources/Common/DataModel/ImageData';
import vtkPiecewiseFunction from 'vtk.js/Sources/Common/DataModel/PiecewiseFunction';
import vtkRenderWindow from 'vtk.js/Sources/Rendering/Core/RenderWindow';
import vtkRenderWindowInteractor from 'vtk.js/Sources/Rendering/Core/RenderWindowInteractor';
import vtkRenderer from 'vtk.js/Sources/Rendering/Core/Renderer';
import vtkVolume from 'vtk.js/Sources/Rendering/Core/Volume';
import vtkVolumeMapper from 'vtk.js/Sources/Rendering/Core/VolumeMapper';

const DIM = 32;
const WIDTH = 320;
const HEIGHT = 160;

// A solid ball pushed towards +X: the offset makes a displacement visible and
// the solid edge makes a rescale visible
function createImageData() {
  const values = new Uint8Array(DIM * DIM * DIM);
  const centre = (DIM - 1) / 2;
  for (let k = 0; k < DIM; k++) {
    for (let j = 0; j < DIM; j++) {
      for (let i = 0; i < DIM; i++) {
        const distance = Math.hypot(i - centre * 1.3, j - centre, k - centre);
        values[i + j * DIM + k * DIM * DIM] = distance < DIM * 0.3 ? 255 : 0;
      }
    }
  }
  const imageData = vtkImageData.newInstance();
  imageData.setDimensions(DIM, DIM, DIM);
  imageData.getPointData().setScalars(
    vtkDataArray.newInstance({
      name: 'scalars',
      numberOfComponents: 1,
      values,
    })
  );
  return imageData;
}

// Bounding box and centroid of the volume's pixels. The backgrounds are dark
// and flat, and the volume is warm and bright.
function measureFootprint(imageData, x0, x1) {
  let minX = Infinity;
  let maxX = -Infinity;
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  for (let y = 0; y < imageData.height; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * imageData.width + x) * 4;
      const r = imageData.data[i];
      const b = imageData.data[i + 2];
      if (r > 90 && r > b + 20) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        sumX += x;
        sumY += y;
        count++;
      }
    }
  }
  return {
    count,
    width: count ? maxX - minX + 1 : 0,
    centroidX: count ? sumX / count : NaN,
    centroidY: count ? sumY / count : NaN,
  };
}

// Two renderers share one canvas, as react-vtk-js lays out a viewport grid.
// The volume sits in the second one, because a renderer whose viewport starts
// at the canvas origin is the one place where the mapper's whole-canvas
// assumptions happen to hold.
function createScene(gc, initialInteractionScale) {
  const container = document.querySelector('body');
  const renderWindowContainer = gc.registerDOMElement(
    document.createElement('div')
  );
  container.appendChild(renderWindowContainer);

  const renderWindow = gc.registerResource(vtkRenderWindow.newInstance());

  const emptyRenderer = gc.registerResource(vtkRenderer.newInstance());
  emptyRenderer.setViewport(0, 0, 0.5, 1);
  emptyRenderer.setBackground(0.1, 0.5, 0.2);
  renderWindow.addRenderer(emptyRenderer);

  const renderer = gc.registerResource(vtkRenderer.newInstance());
  renderer.setViewport(0.5, 0, 1, 1);
  renderer.setBackground(0.1, 0.1, 0.12);
  renderWindow.addRenderer(renderer);

  const glwindow = gc.registerResource(renderWindow.newAPISpecificView());
  glwindow.setContainer(renderWindowContainer);
  renderWindow.addView(glwindow);
  glwindow.setSize(WIDTH, HEIGHT);

  const interactor = vtkRenderWindowInteractor.newInstance();
  interactor.setView(glwindow);
  interactor.initialize();
  interactor.bindEvents(renderWindowContainer);

  const mapper = gc.registerResource(vtkVolumeMapper.newInstance());
  mapper.setInputData(createImageData());
  mapper.setSampleDistance(0.7);
  // With the scale above 1.5 and the interactor animating, the mapper renders
  // at reduced resolution and scales the result back up
  mapper.setInitialInteractionScale(initialInteractionScale);

  const colour = vtkColorTransferFunction.newInstance();
  colour.addRGBPoint(0, 0, 0, 0);
  colour.addRGBPoint(255, 1, 0.55, 0.1);
  const opacity = vtkPiecewiseFunction.newInstance();
  opacity.addPoint(0, 0);
  opacity.addPoint(255, 0.9);

  const volume = gc.registerResource(vtkVolume.newInstance());
  volume.setMapper(mapper);
  volume.getProperty().setRGBTransferFunction(0, colour);
  volume.getProperty().setScalarOpacity(0, opacity);
  renderer.addVolume(volume);
  renderer.resetCamera();

  interactor.requestAnimation('test');

  return { glwindow, renderWindow, volume, interactor };
}

async function capture({ glwindow, renderWindow }) {
  const pending = glwindow.captureNextImage();
  renderWindow.render();
  return testUtils.getImageDataFromURI(await pending);
}

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'Test Volume Mapper reduced resolution render in a multi renderer canvas',
  async () => {
    const gc = testUtils.createGarbageCollector();

    const full = createScene(gc, 1);
    const reduced = createScene(gc, 4);
    // Holding the animation open is what selects the reduced path, and the
    // loop must stop before the render windows are released
    const stopAnimation = () => {
      full.interactor.cancelAnimation('test');
      reduced.interactor.cancelAnimation('test');
    };

    try {
      const fullImage = await capture(full);
      const reducedImage = await capture(reduced);
      const half = Math.floor(fullImage.width / 2);

      // Only the sampling resolution differs, so the volume has to hold its
      // position and size inside its own renderer. Before the fix the reduced
      // render was clipped away entirely here.
      const fullFootprint = measureFootprint(fullImage, half, fullImage.width);
      const reducedFootprint = measureFootprint(
        reducedImage,
        half,
        reducedImage.width
      );
      expect(fullFootprint.count).toBeGreaterThan(0);
      expect(reducedFootprint.count).toBeGreaterThan(0);
      expect(
        Math.hypot(
          reducedFootprint.centroidX - fullFootprint.centroidX,
          reducedFootprint.centroidY - fullFootprint.centroidY
        )
      ).toBeLessThan(4);
      expect(reducedFootprint.width / fullFootprint.width).toBeGreaterThan(0.9);
      expect(reducedFootprint.width / fullFootprint.width).toBeLessThan(1.1);

      // The other renderer has no props, so the volume must not reach it
      expect(measureFootprint(reducedImage, 0, half).count).toBe(0);

      // A fully transparent volume has to leave pure background. If the scratch
      // framebuffer is not cleared over the region being drawn, the previous
      // frame stays in it and shows through.
      const transparent = vtkPiecewiseFunction.newInstance();
      transparent.addPoint(0, 0);
      transparent.addPoint(255, 0);
      reduced.volume.getProperty().setScalarOpacity(0, transparent);
      const clearedImage = await capture(reduced);
      expect(
        measureFootprint(clearedImage, half, clearedImage.width).count
      ).toBe(0);
    } finally {
      stopAnimation();
      gc.releaseResources();
    }
  }
);

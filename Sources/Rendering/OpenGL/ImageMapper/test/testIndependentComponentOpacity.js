import { it, expect } from 'vitest';
import testUtils from 'vtk.js/Sources/Testing/testUtils';
import { createTrackedRenderView } from 'vtk.js/Sources/Testing/renderTestUtils';

import vtkColorTransferFunction from 'vtk.js/Sources/Rendering/Core/ColorTransferFunction';
import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import vtkImageCPRMapper from 'vtk.js/Sources/Rendering/Core/ImageCPRMapper';
import vtkImageData from 'vtk.js/Sources/Common/DataModel/ImageData';
import vtkImageMapper from 'vtk.js/Sources/Rendering/Core/ImageMapper';
import vtkImageResliceMapper from 'vtk.js/Sources/Rendering/Core/ImageResliceMapper';
import vtkImageSlice from 'vtk.js/Sources/Rendering/Core/ImageSlice';
import vtkPiecewiseFunction from 'vtk.js/Sources/Common/DataModel/PiecewiseFunction';
import vtkPlane from 'vtk.js/Sources/Common/DataModel/Plane';
import vtkPolyData from 'vtk.js/Sources/Common/DataModel/PolyData';

const sideLen = 8;
const center = (sideLen - 1) / 2;

function createImageMapper(gc, image) {
  const mapper = gc.registerResource(vtkImageMapper.newInstance());
  mapper.setInputData(image);
  return mapper;
}

function createImageCPRMapper(gc, image) {
  const centerline = gc.registerResource(vtkPolyData.newInstance());
  centerline
    .getPoints()
    .setData(
      Float32Array.from([center, center, 0, center, center, sideLen - 1]),
      3
    );
  centerline.getLines().setData(Uint16Array.from([2, 0, 1]));
  const mapper = gc.registerResource(vtkImageCPRMapper.newInstance());
  mapper.setUseUniformOrientation(true);
  mapper.setImageData(image);
  mapper.setCenterlineData(centerline);
  mapper.setWidth(4);
  return mapper;
}

function createImageResliceMapper(gc, image) {
  const slicePlane = gc.registerResource(vtkPlane.newInstance());
  slicePlane.setOrigin(center, center, center);
  slicePlane.setNormal(0, 0, 1);
  const mapper = gc.registerResource(vtkImageResliceMapper.newInstance());
  mapper.setInputData(image);
  mapper.setSlicePlane(slicePlane);
  return mapper;
}

function readCenterPixel(view) {
  const [width, height] = view.getSize();
  const gl = view.getContext();
  const pixel = new Uint8Array(4);
  const x = Math.floor(width / 2);
  const y = Math.floor(height / 2);
  gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  return pixel;
}

it.skipIf(__VTK_TEST_NO_WEBGL__).each([
  ['vtkImageMapper', createImageMapper],
  ['vtkImageCPRMapper', createImageCPRMapper],
  ['vtkImageResliceMapper', createImageResliceMapper],
])(
  '%s keeps the opacity of components that have a piecewise function',
  (name, createMapper) => {
    const gc = testUtils.createGarbageCollector();
    try {
      const { renderer, renderWindow, view } = createTrackedRenderView(gc);

      const image = gc.registerResource(vtkImageData.newInstance());
      image.setDimensions(sideLen, sideLen, sideLen);
      image.getPointData().setScalars(
        gc.registerResource(
          vtkDataArray.newInstance({
            numberOfComponents: 2,
            values: new Float32Array(2 * sideLen ** 3).fill(1),
          })
        )
      );

      const red = gc.registerResource(vtkColorTransferFunction.newInstance());
      red.addRGBPoint(0, 1, 0, 0);
      red.addRGBPoint(2, 1, 0, 0);
      const green = gc.registerResource(vtkColorTransferFunction.newInstance());
      green.addRGBPoint(0, 0, 1, 0);
      green.addRGBPoint(2, 0, 1, 0);
      const noWeight = gc.registerResource(vtkPiecewiseFunction.newInstance());
      noWeight.addPoint(0, 0);
      noWeight.addPoint(2, 0);

      const actor = gc.registerResource(vtkImageSlice.newInstance());
      actor.setMapper(createMapper(gc, image));
      // Component 1 has no piecewise function, so only its green may show.
      const property = actor.getProperty();
      property.setIndependentComponents(true);
      property.setRGBTransferFunction(0, red);
      property.setRGBTransferFunction(1, green);
      property.setPiecewiseFunction(0, noWeight);

      renderer.addActor(actor);
      renderer.resetCamera();
      renderWindow.render();

      const [r, g] = readCenterPixel(view);
      expect(r).toBeLessThan(10);
      expect(g).toBeGreaterThan(245);
    } finally {
      gc.releaseResources();
    }
  }
);

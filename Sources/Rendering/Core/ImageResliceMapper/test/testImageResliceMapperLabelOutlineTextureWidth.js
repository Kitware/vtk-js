import { it } from 'vitest';
import testUtils from 'vtk.js/Sources/Testing/testUtils';
import 'vtk.js/Sources/Rendering/Misc/RenderingAPIs';

import vtkColorTransferFunction from 'vtk.js/Sources/Rendering/Core/ColorTransferFunction';
import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import vtkImageData from 'vtk.js/Sources/Common/DataModel/ImageData';
import vtkImageResliceMapper from 'vtk.js/Sources/Rendering/Core/ImageResliceMapper';
import vtkImageSlice from 'vtk.js/Sources/Rendering/Core/ImageSlice';
import vtkPiecewiseFunction from 'vtk.js/Sources/Common/DataModel/PiecewiseFunction';
import vtkPlane from 'vtk.js/Sources/Common/DataModel/Plane';
import vtkRenderer from 'vtk.js/Sources/Rendering/Core/Renderer';
import vtkRenderWindow from 'vtk.js/Sources/Rendering/Core/RenderWindow';

// Segment 1500 is past a 1024-wide outline table, and its outline is hidden by
// a thickness of 0 that only a wider table holds.
const SEGMENTS = [
  { label: 1, xRange: [2, 18] },
  { label: 1500, xRange: [22, 38] },
];

function createLabelmap() {
  const dims = [40, 30, 3];
  const values = new Uint16Array(dims[0] * dims[1] * dims[2]);
  for (let k = 0; k < dims[2]; k++) {
    for (let j = 3; j < 27; j++) {
      for (let i = 0; i < dims[0]; i++) {
        const segment = SEGMENTS.find(
          ({ xRange }) => i >= xRange[0] && i < xRange[1]
        );
        if (segment) {
          values[i + dims[0] * (j + dims[1] * k)] = segment.label;
        }
      }
    }
  }
  const imageData = vtkImageData.newInstance();
  imageData.setDimensions(dims);
  imageData
    .getPointData()
    .setScalars(vtkDataArray.newInstance({ numberOfComponents: 1, values }));
  return imageData;
}

// Draws the labelmap with a 2048-wide outline table, set before the first
// render or after it
async function renderLabelmap(gc, widenAfterFirstRender) {
  const container = document.querySelector('body');
  const renderWindowContainer = gc.registerDOMElement(
    document.createElement('div')
  );
  container.appendChild(renderWindowContainer);

  const renderWindow = gc.registerResource(vtkRenderWindow.newInstance());
  const renderer = gc.registerResource(vtkRenderer.newInstance());
  renderWindow.addRenderer(renderer);
  renderer.setBackground(0.3, 0.3, 0.3);

  const mapper = gc.registerResource(vtkImageResliceMapper.newInstance());
  const slicePlane = gc.registerResource(vtkPlane.newInstance());
  slicePlane.setNormal(0, 0, 1);
  slicePlane.setOrigin(0, 0, 1);
  mapper.setSlicePlane(slicePlane);
  mapper.setInputData(createLabelmap());
  if (!widenAfterFirstRender) {
    mapper.setLabelOutlineTextureWidth(2048);
  }

  const actor = gc.registerResource(vtkImageSlice.newInstance());
  actor.setMapper(mapper);

  const color = gc.registerResource(vtkColorTransferFunction.newInstance());
  color.addRGBPoint(0, 0, 0, 0);
  color.addRGBPoint(1, 1, 0, 0);
  color.addRGBPoint(1500, 0, 1, 0);
  const opacity = gc.registerResource(vtkPiecewiseFunction.newInstance());
  opacity.addPoint(0, 0);
  opacity.addPoint(1, 0.3);
  opacity.addPoint(1500, 0.3);

  const thickness = new Array(1500).fill(2);
  thickness[1499] = 0;

  const property = actor.getProperty();
  property.setRGBTransferFunction(color);
  property.setPiecewiseFunction(opacity);
  property.setUseLookupTableScalarRange(true);
  property.setInterpolationTypeToNearest();
  property.setUseLabelOutline(true);
  property.setLabelOutlineThickness(thickness);
  property.setLabelOutlineOpacity(1.0);

  renderer.addActor(actor);
  renderer.getActiveCamera().setParallelProjection(true);
  renderer.resetCamera();

  const glwindow = gc.registerResource(renderWindow.newAPISpecificView());
  glwindow.setContainer(renderWindowContainer);
  renderWindow.addView(glwindow);
  glwindow.setSize(400, 400);

  if (widenAfterFirstRender) {
    renderWindow.render();
    mapper.setLabelOutlineTextureWidth(2048);
  }

  const image = glwindow.captureNextImage();
  renderWindow.render();
  return image;
}

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'Test ImageResliceMapper label outline after its outline table is widened',
  async () => {
    const gc = testUtils.createGarbageCollector();

    const widenedBefore = await renderLabelmap(gc, false);
    const widenedAfter = await renderLabelmap(gc, true);

    await testUtils.compareImages(
      widenedAfter,
      [widenedBefore],
      'Rendering/Core/ImageResliceMapper/testImageResliceMapperLabelOutlineTextureWidth',
      1
    );
  }
);

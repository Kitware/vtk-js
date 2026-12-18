import { it } from 'vitest';
import testUtils from 'vtk.js/Sources/Testing/testUtils';
import 'vtk.js/Sources/Rendering/Misc/RenderingAPIs';

import vtkColorTransferFunction from 'vtk.js/Sources/Rendering/Core/ColorTransferFunction';
import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import vtkImageData from 'vtk.js/Sources/Common/DataModel/ImageData';
import vtkImageMapper from 'vtk.js/Sources/Rendering/Core/ImageMapper';
import vtkImageResliceMapper from 'vtk.js/Sources/Rendering/Core/ImageResliceMapper';
import vtkImageSlice from 'vtk.js/Sources/Rendering/Core/ImageSlice';
import vtkPiecewiseFunction from 'vtk.js/Sources/Common/DataModel/PiecewiseFunction';
import vtkPlane from 'vtk.js/Sources/Common/DataModel/Plane';
import vtkRenderer from 'vtk.js/Sources/Rendering/Core/Renderer';
import vtkRenderWindow from 'vtk.js/Sources/Rendering/Core/RenderWindow';
import vtkRenderWindowInteractor from 'vtk.js/Sources/Rendering/Core/RenderWindowInteractor';
import vtkVolume from 'vtk.js/Sources/Rendering/Core/Volume';
import vtkVolumeMapper from 'vtk.js/Sources/Rendering/Core/VolumeMapper';
import { SlicingMode } from 'vtk.js/Sources/Rendering/Core/ImageMapper/Constants';

// Each segment's outline is hidden by a thickness of 0, and its neighbor entry
// in the outline table is not 0. With a table width that is not a power of two,
// a lookup at a texel edge rather than its center can round to that neighbor
// for these labels.
const LABELS = [8, 27, 53, 105, 192];

function createLabelmap() {
  const dims = [60, 20, 3];
  const values = new Uint16Array(dims[0] * dims[1] * dims[2]);
  for (let k = 0; k < dims[2]; k++) {
    for (let j = 3; j < 17; j++) {
      for (let i = 0; i < dims[0]; i++) {
        const s = Math.floor(i / 12);
        if (i % 12 >= 2 && i % 12 < 10) {
          values[i + dims[0] * (j + dims[1] * k)] = LABELS[s];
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

function thicknessTable(value) {
  const thickness = new Array(200).fill(value);
  LABELS.forEach((label) => {
    thickness[label - 1] = 0;
  });
  return thickness;
}

// Draws the labelmap through one mapper with an outline table of a given width
async function render(gc, kind, width) {
  const container = document.querySelector('body');
  const renderWindowContainer = gc.registerDOMElement(
    document.createElement('div')
  );
  container.appendChild(renderWindowContainer);
  const renderWindow = gc.registerResource(vtkRenderWindow.newInstance());
  const renderer = gc.registerResource(vtkRenderer.newInstance());
  renderWindow.addRenderer(renderer);
  renderer.setBackground(0.3, 0.3, 0.3);

  const color = gc.registerResource(vtkColorTransferFunction.newInstance());
  color.addRGBPoint(0, 0, 0, 0);
  color.addRGBPoint(1, 1, 0, 0);
  color.addRGBPoint(200, 0, 1, 0);
  const opacity = gc.registerResource(vtkPiecewiseFunction.newInstance());
  opacity.addPoint(0, 0);
  opacity.addPoint(1, 0.3);
  opacity.addPoint(200, 0.3);

  let mapper;
  let actor;
  if (kind === 'volume') {
    mapper = gc.registerResource(vtkVolumeMapper.newInstance());
    actor = gc.registerResource(vtkVolume.newInstance());
    const property = actor.getProperty();
    property.setRGBTransferFunction(0, color);
    property.setScalarOpacity(0, opacity);
    property.setInterpolationTypeToNearest();
    property.setUseLabelOutline(true);
    property.setLabelOutlineThickness(thicknessTable(6));
    property.setLabelOutlineOpacity(1.0);
  } else {
    mapper = gc.registerResource(
      kind === 'image'
        ? vtkImageMapper.newInstance()
        : vtkImageResliceMapper.newInstance()
    );
    actor = gc.registerResource(vtkImageSlice.newInstance());
    const property = actor.getProperty();
    property.setRGBTransferFunction(color);
    property.setPiecewiseFunction(opacity);
    property.setUseLookupTableScalarRange(true);
    property.setInterpolationTypeToNearest();
    property.setUseLabelOutline(true);
    // the reslice mapper's outline thickness counts voxels
    property.setLabelOutlineThickness(thicknessTable(kind === 'image' ? 6 : 2));
    property.setLabelOutlineOpacity(1.0);
  }
  mapper.setInputData(createLabelmap());
  mapper.setLabelOutlineTextureWidth(width);
  if (kind === 'image') {
    mapper.setSlicingMode(SlicingMode.K);
    mapper.setSlice(1);
  } else if (kind === 'reslice') {
    const slicePlane = gc.registerResource(vtkPlane.newInstance());
    slicePlane.setNormal(0, 0, 1);
    slicePlane.setOrigin(0, 0, 1);
    mapper.setSlicePlane(slicePlane);
  }
  actor.setMapper(mapper);
  if (kind === 'volume') {
    renderer.addVolume(actor);
  } else {
    renderer.addActor(actor);
  }
  const camera = renderer.getActiveCamera();
  camera.setParallelProjection(true);
  renderer.resetCamera();
  if (kind === 'volume') {
    // A thin slab through the middle slice, as a slice view draws it
    const distance = camera.getDistance();
    camera.setClippingRange(distance - 0.1, distance + 0.1);
  }
  const glwindow = gc.registerResource(renderWindow.newAPISpecificView());
  glwindow.setContainer(renderWindowContainer);
  renderWindow.addView(glwindow);
  glwindow.setSize(600, 200);
  if (kind === 'volume') {
    const interactor = gc.registerResource(
      vtkRenderWindowInteractor.newInstance()
    );
    interactor.setView(glwindow);
    interactor.initialize();
  }
  const image = glwindow.captureNextImage();
  renderWindow.render();
  return image;
}

// A 1500-wide table must draw as a 2048-wide one, whose texel edges are exact
it.skipIf(__VTK_TEST_NO_WEBGL__).each([['volume'], ['image'], ['reslice']])(
  'Test %s mapper label outline with a 1500-wide outline table',
  async (kind) => {
    const gc = testUtils.createGarbageCollector();
    const powerOfTwoWidth = await render(gc, kind, 2048);
    const otherWidth = await render(gc, kind, 1500);
    await testUtils.compareImages(
      otherWidth,
      [powerOfTwoWidth],
      `Rendering/OpenGL/VolumeMapper/testLabelOutlineTextureLookup (${kind})`,
      1
    );
  }
);

// Load the rendering pieces we want to use (for both WebGL and WebGPU)
import '@kitware/vtk.js/Rendering/Profiles/All';

import vtkCylinderSource from '@kitware/vtk.js/Filters/Sources/CylinderSource';
import vtkFullScreenRenderWindow from '@kitware/vtk.js/Rendering/Misc/FullScreenRenderWindow';
import { createLabelMapFromImage, createProperties } from './labelmap';
import { loadCT } from './chest';
import vtkImageResliceMapper from '@kitware/vtk.js/Rendering/Core/ImageResliceMapper';
import vtkImageSlice from '@kitware/vtk.js/Rendering/Core/ImageSlice';
import vtkInteractorStyleImage from '@kitware/vtk.js/Interaction/Style/InteractorStyleImage';
import vtkPlane from '@kitware/vtk.js/Common/DataModel/Plane';
import vtkURLExtract from '@kitware/vtk.js/Common/Core/URLExtract';
import vtkPlaneWidget from '@kitware/vtk.js/Widgets/Widgets3D/ImplicitPlaneWidget';
import vtkWidgetManager from '@kitware/vtk.js/Widgets/Core/WidgetManager';
import { InterpolationType } from '@kitware/vtk.js/Rendering/Core/ImageProperty/Constants';
import { SlabTypes } from '@kitware/vtk.js/Rendering/Core/ImageResliceMapper/Constants';

import GUI from 'lil-gui';

document.title = 'CT · ImageResliceMapperLabelOutline';
const icon = document.createElement('link');
icon.rel = 'icon';
icon.href = 'data:,';
document.head.append(icon);

function showError(error) {
  document.body.textContent = error.message;
  console.error(error);
}

const query = new URLSearchParams(window.location.search);
if (query.has('views') && !query.has('viewAPI')) {
  import('./comparison').then(({ start }) => start(query)).catch(showError);
} else {
  startPlaneExample();
}

function startPlaneExample() {
  const userParams = vtkURLExtract.extractURLParameters();
  const viewAPI = userParams.viewAPI || 'WebGL';

  const fullScreenRenderer = vtkFullScreenRenderWindow.newInstance({
    background: [0.3, 0.3, 0.34],
    defaultViewAPI: viewAPI,
  });
  const renderer = fullScreenRenderer.getRenderer();
  const renderWindow = fullScreenRenderer.getRenderWindow();

  // ----------------------------------------------------------------------------
  // Example code
  // ----------------------------------------------------------------------------

  const { bgPpty, labelPpty, bgRgb, bgOfun, labelRgb, labelOfun } =
    createProperties();
  // Only change the appearance of the label input. The CT has its own property.
  labelPpty.setLabelOutlineSmoothing(viewAPI === 'WebGL' ? 0.79 : 0);
  const mapper = vtkImageResliceMapper.newInstance();
  const slicePlane = vtkPlane.newInstance();
  slicePlane.setNormal(0, 1, 0);
  mapper.setSlicePlane(slicePlane);
  mapper.setSlabType(SlabTypes.MAX);

  const slicePolyDataSource = vtkCylinderSource.newInstance({
    height: 100,
    radius: 100,
    resolution: 20,
    capping: 1,
    center: [100, 100, 100],
  });

  const actor = vtkImageSlice.newInstance();
  actor.setMapper(mapper);

  const iStyle = vtkInteractorStyleImage.newInstance();
  iStyle.setInteractionMode('IMAGE3D');
  renderWindow.getInteractor().setInteractorStyle(iStyle);

  const widgetManager = vtkWidgetManager.newInstance();
  widgetManager.setRenderer(renderer);

  const repStyle = {
    active: {
      plane: {
        opacity: 0.05,
        color: [1, 1, 1],
      },
      normal: {
        opacity: 0.6,
        color: [0, 1, 0],
      },
      origin: {
        opacity: 0.6,
        color: [0, 1, 0],
      },
    },
    inactive: {
      plane: {
        opacity: 0.0,
        color: [1, 1, 1],
      },
      normal: {
        opacity: 0.3,
        color: [0.5, 0, 0],
      },
      origin: {
        opacity: 0.3,
        color: [0.5, 0, 0],
      },
    },
  };

  const widget = vtkPlaneWidget.newInstance();
  widget.getWidgetState().setNormal(0, 0, 1);
  widget.setPlaceFactor(1);
  const w = widgetManager.addWidget(widget);
  w.setRepresentationStyle(repStyle);

  // Store references for later
  let labelMapImage = null;
  let sourceImage = null;

  function updateLabelmap(resolutionFactor = 2) {
    if (!sourceImage) return;

    // Create labelmap with specified resolution factor
    labelMapImage = createLabelMapFromImage(sourceImage, resolutionFactor);
    global.labelMapImage = labelMapImage;

    // Update mapper input at port 1
    mapper.setInputData(labelMapImage, 1);

    console.log(
      `Labelmap resolution: ${labelMapImage.getDimensions().join('x')} ` +
        `(${resolutionFactor}x downsampled from source)`
    );

    renderWindow.render();
  }

  function setImage(im, resolutionFactor = 2) {
    sourceImage = im;
    const bds = im.getBounds();
    const imc = im.getCenter();

    // Set background image as input 0
    mapper.setInputData(im);

    // Create and add labelmap as input 1 with different resolution
    labelMapImage = createLabelMapFromImage(im, resolutionFactor);
    mapper.addInputData(labelMapImage);
    renderer.addActor(actor);

    console.log(
      `Source image resolution: ${im.getDimensions().join('x')}, ` +
        `Labelmap resolution: ${labelMapImage.getDimensions().join('x')}`
    );

    slicePlane.setOrigin(imc);
    slicePolyDataSource.setCenter(imc);
    widget.placeWidget(bds);

    const camera = renderer.getActiveCamera();
    camera.setFocalPoint(...imc);
    camera.setPosition(imc[0], imc[1] - 600, imc[2]);
    camera.setViewUp(0, 0, 1);
    renderer.resetCamera();
    renderer.getActiveCamera().dolly(1.5);
    renderer.resetCameraClippingRange();
    const planeState = widget.getWidgetState();
    planeState.setOrigin(slicePlane.getOrigin());
    planeState.setNormal(slicePlane.getNormal());
    planeState.onModified(() => {
      slicePlane.setOrigin(planeState.getOrigin());
      slicePlane.setNormal(planeState.getNormal());
      slicePolyDataSource.setCenter(planeState.getOrigin());
      slicePolyDataSource.setDirection(planeState.getNormal());
      if (mapper.getSlicePolyData()) {
        slicePolyDataSource.update();
        mapper.setSlicePolyData(slicePolyDataSource.getOutputData());
      }
    });
    renderWindow.render();
  }

  // Set properties on actor (index 0 for background, index 1 for labelmap)
  // setProperty signature: (mapperInputPort, property) when first arg is integer
  actor.setProperty(0, bgPpty);
  actor.setProperty(1, labelPpty);

  const gui = new GUI();
  const params = {
    viewAPI,
    slabEnabled: false,
    slabType: 'MAX',
    slabThickness: 20,
    sliceFunction: 'plane',
    interpolation: 'linear',
    showLabelmap: true,
    useLabelOutline: true,
    outlineThickness: 1,
    outlineOpacity: 1.0,
    fillOpacity: 0.2,
    labelmapResolution: 2,
    smoothing: labelPpty.getLabelOutlineSmoothing(),
    brush: () => {
      window.location.search = '?views=4&sample=official';
    },
  };

  gui
    .add(params, 'viewAPI', ['WebGL', 'WebGPU'])
    .name('Renderer')
    .onChange((api) => {
      const query = new URLSearchParams(window.location.search);
      query.set('viewAPI', api);
      window.location.search = query.toString();
    });

  function applySlabEnabled() {
    if (params.slabEnabled) {
      mapper.setSlabThickness(Number(params.slabThickness));
    } else {
      mapper.setSlabThickness(0);
    }
    renderWindow.render();
  }

  function applySlabType() {
    if (params.slabType === 'MIN') {
      mapper.setSlabType(SlabTypes.MIN);
    } else if (params.slabType === 'SUM') {
      mapper.setSlabType(SlabTypes.SUM);
    } else if (params.slabType === 'MEAN') {
      mapper.setSlabType(SlabTypes.MEAN);
    } else {
      mapper.setSlabType(SlabTypes.MAX);
    }
    renderWindow.render();
  }

  function applySliceFunction() {
    if (params.sliceFunction === 'plane') {
      mapper.setSlicePolyData(null);
    } else {
      slicePolyDataSource.update();
      mapper.setSlicePolyData(slicePolyDataSource.getOutputData());
    }
    renderWindow.render();
  }

  function applyInterpolation() {
    if (params.interpolation === 'linear') {
      bgPpty.setInterpolationType(InterpolationType.LINEAR);
    } else {
      bgPpty.setInterpolationType(InterpolationType.NEAREST);
    }
    renderWindow.render();
  }

  gui
    .add(params, 'sliceFunction', ['plane', 'cylinder'])
    .name('Slice function')
    .onChange((value) => {
      params.sliceFunction = value;
      applySliceFunction();
    });

  gui
    .add(params, 'interpolation', ['linear', 'nearest'])
    .name('Interpolation')
    .onChange((value) => {
      params.interpolation = value;
      applyInterpolation();
    });

  gui
    .add(params, 'slabEnabled')
    .name('Slab mode')
    .onChange((value) => {
      params.slabEnabled = value;
      applySlabEnabled();
    });

  gui
    .add(params, 'slabType', ['MIN', 'MAX', 'MEAN', 'SUM'])
    .name('Slab type')
    .onChange((value) => {
      params.slabType = value;
      applySlabType();
    });

  gui
    .add(params, 'slabThickness', 1, 40, 1)
    .name('Slab thickness')
    .onChange((value) => {
      params.slabThickness = Number(value);
      applySlabEnabled();
    });

  // Labelmap controls
  labelPpty.setLabelOutlineThickness([params.outlineThickness]);
  const labelmapFolder = gui.addFolder('Labelmap');
  if (viewAPI === 'WebGL') {
    const smoothingControl = labelmapFolder
      .add(params, 'smoothing', 0, 1, 0.01)
      .name('Smoothing')
      .onChange((value) => {
        labelPpty.setLabelOutlineSmoothing(value);
        renderWindow.render();
      });
    const syncSmoothing = () => {
      const normal = slicePlane.getNormal();
      const aligned = normal.some((n) => Math.abs(n) > 0.99999);
      smoothingControl.enable(
        params.showLabelmap &&
          params.useLabelOutline &&
          !params.slabEnabled &&
          params.sliceFunction === 'plane' &&
          aligned
      );
    };
    gui.onChange(syncSmoothing);
    slicePlane.onModified(syncSmoothing);
  }
  labelmapFolder.add(params, 'brush').name('Brush and 4 views');

  labelmapFolder
    .add(params, 'showLabelmap')
    .name('Show Labelmap')
    .onChange((value) => {
      labelOfun.removeAllPoints();
      labelOfun.addPoint(0, 0);
      if (value) {
        labelOfun.addPoint(1, params.fillOpacity);
        labelOfun.addPoint(2, params.fillOpacity);
        labelOfun.addPoint(3, params.fillOpacity);
      } else {
        labelOfun.addPoint(1, 0);
        labelOfun.addPoint(2, 0);
        labelOfun.addPoint(3, 0);
      }
      labelPpty.setUseLabelOutline(value && params.useLabelOutline);
      renderWindow.render();
    });

  labelmapFolder
    .add(params, 'fillOpacity', 0, 1, 0.1)
    .name('Fill Opacity')
    .onChange((value) => {
      labelOfun.removeAllPoints();
      labelOfun.addPoint(0, 0);
      if (!params.showLabelmap) return;
      labelOfun.addPoint(1, value);
      labelOfun.addPoint(2, value);
      labelOfun.addPoint(3, value);
      renderWindow.render();
    });

  labelmapFolder
    .add(params, 'useLabelOutline')
    .name('Enable Outline')
    .onChange((value) => {
      labelPpty.setUseLabelOutline(params.showLabelmap && value);
      renderWindow.render();
    });

  labelmapFolder
    .add(params, 'outlineThickness', 1, 10, 1)
    .name('Outline Thickness')
    .onChange((value) => {
      labelPpty.setLabelOutlineThickness([value, value, value, value]);
      renderWindow.render();
    });

  labelmapFolder
    .add(params, 'outlineOpacity', 0, 1, 0.1)
    .name('Outline Opacity')
    .onChange((value) => {
      labelPpty.setLabelOutlineOpacity(value);
      renderWindow.render();
    });

  labelmapFolder
    .add(params, 'labelmapResolution', 1, 4, 1)
    .name('Resolution Factor')
    .onChange((value) => {
      updateLabelmap(value);
    });

  applySliceFunction();
  applyInterpolation();
  applySlabType();
  applySlabEnabled();

  // Start on a single plane so the smoothing control is available.
  loadCT()
    .then((image) => {
      setImage(image, params.labelmapResolution);
      global.sourceImage = image;
      global.labelMapImage = labelMapImage;
    })
    .catch(showError);

  // -----------------------------------------------------------
  // Make some variables global so that you can inspect and
  // modify objects in your browser's developer console:
  // -----------------------------------------------------------
  global.actor = actor;
  global.mapper = mapper;
  global.bgProperty = bgPpty;
  global.labelProperty = labelPpty;
  global.bgRgb = bgRgb;
  global.labelRgb = labelRgb;
  global.bgOfun = bgOfun;
  global.labelOfun = labelOfun;
  global.renderer = renderer;
  global.renderWindow = renderWindow;
  global.widget = w;
}

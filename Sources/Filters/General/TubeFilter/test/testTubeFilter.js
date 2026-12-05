import { it, expect } from 'vitest';
import testUtils from 'vtk.js/Sources/Testing/testUtils';

import vtk from 'vtk.js/Sources/vtk';
import vtkActor from 'vtk.js/Sources/Rendering/Core/Actor';
import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import vtkMapper from 'vtk.js/Sources/Rendering/Core/Mapper';
import * as vtkMath from 'vtk.js/Sources/Common/Core/Math';
import 'vtk.js/Sources/Rendering/Misc/RenderingAPIs';
import vtkPoints from 'vtk.js/Sources/Common/Core/Points';
import vtkPolyData from 'vtk.js/Sources/Common/DataModel/PolyData';
import vtkRenderWindow from 'vtk.js/Sources/Rendering/Core/RenderWindow';
import vtkRenderer from 'vtk.js/Sources/Rendering/Core/Renderer';
import vtkTubeFilter from 'vtk.js/Sources/Filters/General/TubeFilter';
import { setLoggerFunction } from 'vtk.js/Sources/macros';

import {
  ColorMode,
  ScalarMode,
} from 'vtk.js/Sources/Rendering/Core/Mapper/Constants';
import { DesiredOutputPrecision } from 'vtk.js/Sources/Common/DataModel/DataSetAttributes/Constants';
import { VtkDataTypes } from 'vtk.js/Sources/Common/Core/DataArray/Constants';
import { VaryRadius } from 'vtk.js/Sources/Filters/General/TubeFilter/Constants';

import baseline from './testTubeFilter.png';

it('Test vtkTubeFilter instance', () => {
  expect(vtkTubeFilter, 'Make sure the class definition exists.').toBeTruthy();
  const instance = vtkTubeFilter.newInstance();
  expect(instance, 'Make sure an instance can be created.').toBeTruthy();
});

const numSegments = 3;

function initializePolyData(dType) {
  const seed = 15322;
  if (vtkMath.getSeed() !== seed) {
    vtkMath.randomSeed(seed);
  }
  let pointType = VtkDataTypes.FLOAT;
  if (dType === DesiredOutputPrecision.SINGLE) {
    pointType = VtkDataTypes.FLOAT;
  } else if (dType === DesiredOutputPrecision.DOUBLE) {
    pointType = VtkDataTypes.DOUBLE;
  }
  const polyData = vtkPolyData.newInstance();
  const points = vtkPoints.newInstance({ dataType: pointType });
  points.setNumberOfPoints(numSegments + 1);
  const pointData = new Float32Array(3 * (numSegments + 1));
  const verts = new Uint32Array(2 * (numSegments + 1));
  const lines = new Uint32Array(numSegments + 2);
  lines[0] = numSegments + 1;
  const scalarsData = new Float32Array(numSegments + 1);
  const scalars = vtkDataArray.newInstance({
    name: 'Scalars',
    values: scalarsData,
  });

  for (let i = 0; i < numSegments + 1; ++i) {
    for (let j = 0; j < 3; ++j) {
      pointData[3 * i + j] = vtkMath.random();
    }
    scalarsData[i] = i * 0.1;
    verts[i] = 1;
    verts[i + 1] = i;
    lines[i + 1] = i;
  }

  points.setData(pointData);
  polyData.setPoints(points);
  polyData.getVerts().setData(verts);
  polyData.getLines().setData(lines);
  polyData.getPointData().setScalars(scalars);
  return polyData;
}

it('Test vtkTubeFilter execution', () => {
  const polyData = initializePolyData(DesiredOutputPrecision.DOUBLE);

  const tubeFilter1 = vtkTubeFilter.newInstance({
    outputPointsPrecision: DesiredOutputPrecision.DOUBLE,
    capping: false,
    numberOfSides: 3,
  });
  tubeFilter1.setInputData(polyData);
  const tubeOutput1 = tubeFilter1.getOutputData();
  expect(
    tubeOutput1.getPoints().getDataType() === VtkDataTypes.DOUBLE,
    'Make sure the output data type is double.'
  ).toBeTruthy();
  expect(
    tubeOutput1.getPoints().getNumberOfPoints() === 12,
    'Make sure the output number of points is correct without capping.'
  ).toBeTruthy();
  expect(
    tubeOutput1.getPointData().getNormals().getNumberOfTuples() === 12,
    'Make sure the output number of normals is correct without capping.'
  ).toBeTruthy();

  const tubeFilter2 = vtkTubeFilter.newInstance({
    outputPointsPrecision: DesiredOutputPrecision.SINGLE,
    capping: true,
    numberOfSides: 3,
  });
  tubeFilter2.setInputData(polyData);
  const tubeOutput2 = tubeFilter2.getOutputData();
  expect(
    tubeOutput2.getPoints().getDataType() === VtkDataTypes.FLOAT,
    'Make sure the output data type is float.'
  ).toBeTruthy();
  expect(
    tubeOutput2.getPoints().getNumberOfPoints() === 18,
    'Make sure the output number of points is correct with capping.'
  ).toBeTruthy();
  expect(
    tubeOutput2.getPointData().getNormals().getNumberOfTuples() === 18,
    'Make sure the output number of normals is correct with capping.'
  ).toBeTruthy();
});

it.skipIf(__VTK_TEST_NO_WEBGL__)('Test vtkTubeFilter rendering', () => {
  const gc = testUtils.createGarbageCollector();
  expect('rendering', 'vtkTubeFilter Rendering').toBeTruthy();

  // Create some control UI
  const container = document.querySelector('body');
  const renderWindowContainer = gc.registerDOMElement(
    document.createElement('div')
  );
  container.appendChild(renderWindowContainer);

  // create what we will view
  const renderWindow = gc.registerResource(vtkRenderWindow.newInstance());
  const renderer = gc.registerResource(vtkRenderer.newInstance());
  renderWindow.addRenderer(renderer);
  renderer.setBackground(0.32, 0.34, 0.43);

  const actor = gc.registerResource(vtkActor.newInstance());
  renderer.addActor(actor);

  const mapper = gc.registerResource(vtkMapper.newInstance());
  actor.setMapper(mapper);

  const polyData = initializePolyData(DesiredOutputPrecision.DOUBLE);
  const tubeFilter = vtkTubeFilter.newInstance();
  tubeFilter.setCapping(false);
  tubeFilter.setNumberOfSides(50);
  tubeFilter.setRadius(0.05);
  tubeFilter.setVaryRadius(VaryRadius.VARY_RADIUS_BY_SCALAR);

  tubeFilter.setInputData(polyData);
  tubeFilter.setInputArrayToProcess(0, 'Scalars', 'PointData', 'Scalars');
  mapper.setInputConnection(tubeFilter.getOutputPort());
  mapper.set({
    colorByArrayName: 'Scalars',
    colorMode: ColorMode.MAP_SCALARS,
    interpolateScalarsBeforeMapping: true,
    scalarMode: ScalarMode.USE_POINT_FIELD_DATA,
    scalarVisibility: true,
  });

  // now create something to view it, in this case webgl
  const glwindow = gc.registerResource(renderWindow.newAPISpecificView());
  glwindow.setContainer(renderWindowContainer);
  renderWindow.addView(glwindow);
  glwindow.setSize(400, 400);

  const camera = renderer.getActiveCamera();
  camera.yaw(40);
  renderer.resetCamera();

  const promise = glwindow
    .captureNextImage()
    .then((image) =>
      testUtils.compareImages(
        image,
        [baseline],
        'Filters/General/TubeFilter/testTubeFilter',
        2.5
      )
    )
    .finally(gc.releaseResources);
  renderWindow.render();
  return promise;
});

it('Test vtkTubeFilter numberOfPoints', () => {
  const numberOfSides = 3;
  const numberOfLines = 2;
  const sidesShareVertices = 1;

  const polyData = vtkPolyData.newInstance();

  const points = new Uint32Array([
    0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5,
  ]);
  const lines = new Uint32Array([2, 0, 1, 4, 2, 3, 4, 5]);

  polyData.getPoints().setData(points);
  polyData.getLines().setData(lines);

  const tubeFilter = vtkTubeFilter.newInstance();
  tubeFilter.setCapping(false);
  tubeFilter.setNumberOfSides(numberOfSides);

  tubeFilter.setInputData(polyData);

  const tubeOutput = tubeFilter.getOutputData();

  // Each segment should have numberOfPoints * sidesShareVertices * numberOfSides
  // sidesShareVertices = 1
  // numberOfSides = 3
  // 2 * 1 * 3 + 4 * 1 * 3
  expect(
    tubeOutput.getPoints().getNumberOfPoints() ===
      2 * sidesShareVertices * numberOfSides +
        4 * sidesShareVertices * numberOfSides,
    'Make sure the output number of points is correct.'
  ).toBeTruthy();

  tubeFilter.setCapping(true);

  tubeFilter.setInputData(polyData);

  const tubeOutputCapping = tubeFilter.getOutputData();

  // Each segment should have numberOfPoints * sidesShareVertices * numberOfSides
  // sidesShareVertices = 1
  // numberOfSides = 3
  // 2 * 1 * 3 + 4 * 1 * 3
  // Caps should have numberOfSides * 2 (each end) * numberOfLines
  expect(
    tubeOutputCapping.getPoints().getNumberOfPoints() ===
      2 * sidesShareVertices * numberOfSides +
        4 * sidesShareVertices * numberOfSides +
        numberOfLines * numberOfSides * 2,
    'Make sure the output number of points is correct with capping.'
  ).toBeTruthy();
});

it('Test vtkTubeFilter celldata/pointdata copying', () => {
  const polydata = vtk({
    vtkClass: 'vtkPolyData',
    points: {
      vtkClass: 'vtkPoints',
      dataType: 'Float32Array',
      numberOfComponents: 3,
      values: [0, 0, 0, 1, 0, 0.25, 1, 1, 0, 0, 1, 0.25],
    },
    lines: {
      vtkClass: 'vtkCellArray',
      dataType: 'Uint16Array',
      values: [2, 0, 1, 2, 1, 2, 2, 2, 3],
    },
    pointData: {
      vtkClass: 'vtkDataSetAttributes',
      activeScalars: 0,
      arrays: [
        {
          data: {
            vtkClass: 'vtkDataArray',
            name: 'head',
            dataType: 'Float32Array',
            values: [0, 1, 1, 2],
          },
        },
        {
          data: {
            vtkClass: 'vtkDataArray',
            name: 'elevation',
            dataType: 'Float32Array',
            values: [1, 2, 3, 4],
          },
        },
        {
          data: {
            vtkClass: 'vtkDataArray',
            name: 'pressure',
            dataType: 'Float32Array',
            values: [2, 0, 0, 2],
          },
        },
      ],
    },
    cellData: {
      vtkClass: 'vtkDataSetAttributes',
      activeScalars: 0,
      arrays: [
        {
          data: {
            vtkClass: 'vtkDataArray',
            name: 'diameter',
            dataType: 'Float32Array',
            values: [1, 2, 3],
          },
        },
        {
          data: {
            vtkClass: 'vtkDataArray',
            name: 'flow',
            dataType: 'Float32Array',
            values: [2, 1, 2],
          },
        },
      ],
    },
  });

  const filter = vtkTubeFilter.newInstance();
  filter.setNumberOfSides(3);

  filter.setInputData(polydata);
  const output = filter.getOutputData();

  ['head', 'elevation', 'pressure'].forEach((name, i) => {
    expect(
      output.getPointData().getArray(i).getName() === name,
      `Point array ${i} is the ${name} array`
    ).toBeTruthy();
  });

  ['diameter', 'flow'].forEach((name, i) => {
    expect(
      output.getCellData().getArray(i).getName() === name,
      `Cell array ${i} is the ${name} array`
    ).toBeTruthy();
  });

  expect(
    testUtils.arrayEquals(
      output.getPointData().getArrayByName('elevation').getData(),
      [1, 1, 1, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 4, 4, 4]
    ),
    'elevation point data is copied correctly'
  ).toBeTruthy();

  expect(
    testUtils.arrayEquals(
      output.getCellData().getArrayByName('flow').getData(),
      [2, 2, 2, 1, 1, 1, 2, 2, 2]
    ),
    'flow cell data is copied correctly'
  ).toBeTruthy();

  expect(
    testUtils.arrayEquals(
      output.getCellData().getArrayByName('diameter').getData(),
      [1, 1, 1, 2, 2, 2, 3, 3, 3]
    ),
    'diameter cell data is copied correctly'
  ).toBeTruthy();
});

it('Test vtkTubeFilter sliding normals on a polyline with a diagonal last segment', () => {
  const warnings = [];
  const originalWarn = console.warn;
  setLoggerFunction('warn', (...args) => {
    warnings.push(args.join(' '));
  });

  try {
    // The first two segments produce the normal [0, 1, 0]. With the
    // aliasing bug, that normal is reused for every point; at the start of
    // the last segment the averaged direction becomes parallel to it, which
    // triggers "Bad normal" and drops the rest of the tube.
    const numberOfSides = 8;
    const centerline = [0, 0, 0, 1, 0, 0, 1, 0, -1, 0, 1, -2, 1, 2, -1];
    const line = [5, 0, 1, 2, 3, 4];
    const scalars = [1, 1.25, 1.5, 1.75, 2];
    const radius = 0.5;
    const radiusFactor = 2;

    const polyData = vtkPolyData.newInstance();
    const points = vtkPoints.newInstance({ dataType: VtkDataTypes.FLOAT });
    points.setData(new Float32Array(centerline));
    const scalarArray = vtkDataArray.newInstance({
      name: 'Scalars',
      values: new Float32Array(scalars),
    });

    polyData.setPoints(points);
    polyData.getLines().setData(new Uint32Array(line));
    polyData.getPointData().setScalars(scalarArray);

    const tubeFilter = vtkTubeFilter.newInstance({
      capping: false,
      numberOfSides,
      radius,
      radiusFactor,
      varyRadius: VaryRadius.VARY_RADIUS_BY_SCALAR,
    });
    tubeFilter.setInputData(polyData);
    tubeFilter.setInputArrayToProcess(0, 'Scalars', 'PointData', 'Scalars');

    const output = tubeFilter.getOutputData();
    const outputPoints = output.getPoints().getData();
    const outputNormals = output.getPointData().getNormals().getData();

    expect(
      warnings,
      'vtkTubeFilter should not emit degenerate normal warnings'
    ).toEqual([]);

    expect(output.getPoints().getNumberOfPoints()).toBe(
      scalars.length * numberOfSides
    );
    expect(outputNormals.length).toBe(3 * scalars.length * numberOfSides);

    for (let i = 0; i < outputPoints.length; i += 1) {
      expect(Number.isFinite(outputPoints[i])).toBe(true);
    }

    for (let i = 0; i < outputNormals.length; i += 3) {
      const normalLength = Math.hypot(
        outputNormals[i],
        outputNormals[i + 1],
        outputNormals[i + 2]
      );
      expect(Number.isFinite(normalLength)).toBe(true);
      expect(normalLength).toBeCloseTo(1, 4);
    }

    const radiusAt = (pointIndex) => {
      const center = centerline.slice(pointIndex * 3, pointIndex * 3 + 3);
      const vertexOffset = pointIndex * numberOfSides * 3;
      const vertex = outputPoints.slice(vertexOffset, vertexOffset + 3);
      return Math.hypot(
        vertex[0] - center[0],
        vertex[1] - center[1],
        vertex[2] - center[2]
      );
    };

    const scalarRange = Math.max(...scalars) - Math.min(...scalars);
    const expectedRadiusAt = (pointIndex) => {
      const sFactor =
        1 +
        ((radiusFactor - 1) * (scalars[pointIndex] - Math.min(...scalars))) /
          scalarRange;
      return radius * sFactor;
    };

    expect(radiusAt(3)).toBeCloseTo(expectedRadiusAt(3), 4);
    expect(radiusAt(4)).toBeCloseTo(expectedRadiusAt(4), 4);

    const lastSegmentMidpointRadius = (radiusAt(3) + radiusAt(4)) / 2;
    expect(lastSegmentMidpointRadius).toBeGreaterThan(0);
  } finally {
    setLoggerFunction('warn', originalWarn);
  }
});

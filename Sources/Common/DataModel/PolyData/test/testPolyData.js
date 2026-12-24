import { it, expect } from 'vitest';
import vtkLine from 'vtk.js/Sources/Common/DataModel/Line';
import vtkTriangle from 'vtk.js/Sources/Common/DataModel/Triangle';
import vtkPolyData from 'vtk.js/Sources/Common/DataModel/PolyData';
import { CellType } from 'vtk.js/Sources/Common/DataModel/CellTypes/Constants';

it('Test vtkPolyData instance', () => {
  expect(vtkPolyData, 'Make sure the class definition exists').toBeTruthy();
  const instance = vtkPolyData.newInstance();
  expect(instance).toBeTruthy();
});

it('Test vtkPolyData cells', () => {
  const polyData = vtkPolyData.newInstance();

  const pointCount = 3 * 200; // Must be a multiple of 3
  const points = new Float32Array(pointCount * 3);
  // Create a perimeter multi-line
  const edges = new Uint32Array(pointCount + 2);
  edges[0] = pointCount + 1;
  edges[pointCount] = 0;
  // Create triangles
  const triangles = new Uint32Array(pointCount / 3);
  let tIndex = 0;
  for (let i = 0; i < pointCount; i++) {
    const radius = i % 2 === 1 ? 2 : 0.8;
    points[3 * i + 0] = radius * Math.cos(((2 * i - 1) * Math.PI) / pointCount);
    points[3 * i + 1] = radius * Math.sin(((2 * i - 1) * Math.PI) / pointCount);
    points[3 * i + 2] = 0;

    edges[1 + i] = i;
    if (i % 3 === 0) {
      triangles[tIndex++] = 3;
    }
    triangles[tIndex++] = i;
  }

  polyData.getPoints().setData(points, 3);
  polyData.getLines().setData(edges, 1);
  polyData.getPolys().setData(triangles, 1);

  console.time('buildCells');
  polyData.buildCells();
  console.timeEnd('buildCells');

  console.time('buildLinks');
  polyData.buildLinks();
  console.timeEnd('buildLinks');

  const firstLineCell = 0;
  const firstPolyCell = firstLineCell + polyData.getNumberOfLines();

  expect(
    polyData.getCell(firstLineCell).getNumberOfPoints() === pointCount + 1,
    'Line cell should be made of the number of points plus 1'
  ).toBeTruthy();
  expect(
    polyData.getCell(firstPolyCell).getNumberOfPoints() === 3,
    'Triangle cells should be made of 3 points'
  ).toBeTruthy();

  // Test performance on getCells with or without hint:

  // Lines
  console.time('Line getCells with Hint');
  const line = vtkLine.newInstance();
  for (let cellId = 0; cellId < polyData.getNumberOfLines(); ++cellId) {
    polyData.getCell(cellId, line);
  }
  console.timeEnd('Line getCells with Hint');

  console.time('Line getCells without Hint');
  for (let cellId = 0; cellId < polyData.getNumberOfLines(); ++cellId) {
    polyData.getCell(cellId);
  }
  console.timeEnd('Line getCells without Hint');

  // Polys
  console.time('getCells with Hint');
  const triangle = vtkTriangle.newInstance();
  for (let cellId = 0; cellId < polyData.getNumberOfPolys(); ++cellId) {
    polyData.getCell(cellId + firstPolyCell, triangle);
  }
  console.timeEnd('getCells with Hint');

  console.time('getCells without Hint');
  for (let cellId = 0; cellId < polyData.getNumberOfPolys(); ++cellId) {
    polyData.getCell(cellId + firstPolyCell);
  }
  console.timeEnd('getCells without Hint');

  // Test consistent results
  expect(polyData.getCell(firstPolyCell, triangle)).toEqual(triangle);
});

it('Test vtkPolyData buildCells with polys and strips', () => {
  const polyData = vtkPolyData.newInstance();
  polyData
    .getPoints()
    .setData(
      Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 2, 0, 0, 2, 1, 0]),
      3
    );
  polyData.getPolys().setData(Uint32Array.from([3, 0, 1, 2, 3, 1, 3, 2]));
  polyData.getStrips().setData(Uint32Array.from([4, 1, 3, 4, 5]));

  polyData.buildCells();

  expect(polyData.getCellType(0)).toBe(CellType.VTK_TRIANGLE);
  expect(polyData.getCellType(1)).toBe(CellType.VTK_TRIANGLE);
  expect(polyData.getCellType(2)).toBe(CellType.VTK_TRIANGLE_STRIP);
  expect(Array.from(polyData.getCellPoints(1).cellPointIds)).toEqual([1, 3, 2]);
  expect(Array.from(polyData.getCellPoints(2).cellPointIds)).toEqual([
    1, 3, 4, 5,
  ]);
});

it('Test vtkPolyData getCell on a polygon', () => {
  const polyData = vtkPolyData.newInstance();
  polyData
    .getPoints()
    .setData(
      Float32Array.from([
        9, 9, 9, 0, 0, 0, 2, 0, 0, 3, 1, 0, 1, 2, 0, -1, 1, 0,
      ]),
      3
    );
  polyData.getPolys().setData(Uint32Array.from([5, 1, 2, 3, 4, 5]));
  polyData.buildCells();

  const polygon = polyData.getCell(0);

  expect(polygon.isA('vtkPolygon')).toBe(true);
  expect(polygon.getNumberOfPoints()).toBe(5);
  expect(Array.from(polygon.getPointsIds())).toEqual([1, 2, 3, 4, 5]);
  expect(polygon.getPoints().getPoint(2)).toEqual([3, 1, 0]);
});

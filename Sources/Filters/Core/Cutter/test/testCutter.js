import { it, expect } from 'vitest';
import vtkCubeSource from 'vtk.js/Sources/Filters/Sources/CubeSource';
import vtkCutter from 'vtk.js/Sources/Filters/Core/Cutter';
import vtkPlane from 'vtk.js/Sources/Common/DataModel/Plane';

it('Test vtkCutter cutCube', () => {
  const plane = vtkPlane.newInstance();
  plane.setNormal(1.0, 0.0, 0.0);
  plane.setOrigin(0.0, 0.0, 0.0);

  const cube = vtkCubeSource.newInstance();

  const cutter = vtkCutter.newInstance();
  cutter.setCutFunction(plane);
  cutter.setInputData(cube.getOutputData());
  cutter.update();

  const cutCube = cutter.getOutputData();
  const points = cutCube.getPoints();
  const lines = cutCube.getLines();
  expect(points.getNumberOfPoints()).toBe(4);
  expect(lines.getNumberOfCells()).toBe(4);
  // Check the generated points
  const correctPoints = [
    [0, -0.5, 0.5],
    [0, -0.5, -0.5],
    [0, 0.5, -0.5],
    [0, 0.5, 0.5],
  ];
  correctPoints.forEach((correctPoint) => {
    const pointId = points.findPoint(correctPoint);
    expect(pointId > -1).toBeTruthy();
  });
});

it('Test vtkCutter with a cut value other than 0', () => {
  // The bottom of the cube is at z = 0, where the cut function is 0
  const cube = vtkCubeSource.newInstance({ center: [0, 0, 0.5] });

  const cut = (originZ, cutValue) => {
    const cutter = vtkCutter.newInstance({ cutValue });
    cutter.setCutFunction(
      vtkPlane.newInstance({ normal: [0, 0, 1], origin: [0, 0, originZ] })
    );
    cutter.setInputData(cube.getOutputData());
    cutter.update();
    return cutter.getOutputData();
  };

  // Cutting at a distance from a plane is the same as moving the plane
  [0.25, 0.5, 1].forEach((height) => {
    const output = cut(0, height);
    const expected = cut(height, 0);
    expect(expected.getPoints().getNumberOfPoints()).toBe(4);
    expect(Array.from(output.getPoints().getData())).toEqual(
      Array.from(expected.getPoints().getData())
    );
    expect(Array.from(output.getLines().getData())).toEqual(
      Array.from(expected.getLines().getData())
    );
  });
});

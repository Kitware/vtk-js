import { it, expect } from 'vitest';
import { mat4 } from 'gl-matrix';
import vtkMapper from 'vtk.js/Sources/Rendering/Core/Mapper';
import vtkPlane from 'vtk.js/Sources/Common/DataModel/Plane';

it('Test vtkAbstractMapper publicAPI', () => {
  const mapper = vtkMapper.newInstance();
  expect(mapper.getClippingPlanes().length).toBe(0);

  const normals = [
    [1.0, 0.0, 0.0],
    [0.0, 1.0, 0.0],
    [0.0, 0.0, 1.0],
  ];

  const plane = vtkPlane.newInstance({ normal: normals[0] });
  mapper.addClippingPlane(plane);
  expect(mapper.getClippingPlanes().length).toBe(1);
  mapper.removeClippingPlane(plane);
  expect(mapper.getClippingPlanes().length).toBe(0);
  mapper.setClippingPlanes(plane);
  expect(mapper.getClippingPlanes().length).toBe(1);
  mapper.removeAllClippingPlanes();
  expect(mapper.getClippingPlanes().length).toBe(0);
  mapper.removeClippingPlane(plane);

  const plane2 = vtkPlane.newInstance({ normal: normals[1] });
  const plane3 = vtkPlane.newInstance({ normal: normals[2] });

  mapper.setClippingPlanes([plane, plane2, plane3]);
  expect(mapper.getClippingPlanes().length).toBe(3);
  mapper.removeClippingPlane(plane);
  expect(mapper.getClippingPlanes().length).toBe(2);
  for (let i = 0; i < mapper.getClippingPlanes().length; i++) {
    const normal = mapper.getClippingPlanes()[i].getNormal();
    const refNormal = normals[i + 1];
    for (let j = 0; j < 3; j++) {
      expect(normal[j]).toBe(refNormal[j]);
    }
  }
});

it('getClippingPlaneInDataCoords takes a column-major matrix', () => {
  const mapper = vtkMapper.newInstance();
  mapper.addClippingPlane(
    vtkPlane.newInstance({ origin: [5, 0, 0], normal: [1, 0, 0] })
  );
  const dataToWorld = mat4.create();
  mat4.translate(dataToWorld, dataToWorld, [3, 0, 0]);
  mat4.scale(dataToWorld, dataToWorld, [2, 1, 1]);

  const plane = [];
  mapper.getClippingPlaneInDataCoords(dataToWorld, 0, plane);

  // World x = 5 is data x = 1
  expect(plane).toEqual([2, 0, 0, -2]);
});

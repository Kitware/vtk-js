import { it, expect } from 'vitest';
import vtkPolyData from 'vtk.js/Sources/Common/DataModel/PolyData';
import vtkXMLPolyDataReader from 'vtk.js/Sources/IO/XML/XMLPolyDataReader';
import vtkXMLPolyDataWriter from 'vtk.js/Sources/IO/XML/XMLPolyDataWriter';

it('vtkXMLPolyDataWriter writes the values of a typed array view', () => {
  const buffer = new Float32Array([99, 99, 99, 0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const polyData = vtkPolyData.newInstance();
  polyData.getPoints().setData(buffer.subarray(3), 3);
  polyData.getPolys().setData(new Uint32Array([3, 0, 1, 2]));

  const writer = vtkXMLPolyDataWriter.newInstance({ blockSize: 16 });
  const fileContents = writer.write(polyData);

  const reader = vtkXMLPolyDataReader.newInstance();
  reader.parseAsArrayBuffer(new TextEncoder().encode(fileContents));
  const points = reader.getOutputData().getPoints().getData();

  expect(Array.from(points)).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0]);
});

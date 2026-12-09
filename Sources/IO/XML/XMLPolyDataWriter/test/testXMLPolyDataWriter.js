import { it, expect } from 'vitest';
import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import vtkPolyData from 'vtk.js/Sources/Common/DataModel/PolyData';
import vtkXMLPolyDataReader from 'vtk.js/Sources/IO/XML/XMLPolyDataReader';
import vtkXMLPolyDataWriter from 'vtk.js/Sources/IO/XML/XMLPolyDataWriter';
import vtkXMLWriter from 'vtk.js/Sources/IO/XML/XMLWriter';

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

function polyDataWithFieldData() {
  const polyData = vtkPolyData.newInstance();
  polyData.getPoints().setData(new Float32Array([0, 0, 0]), 3);
  polyData.getFieldData().addArray(
    vtkDataArray.newInstance({
      name: 'time',
      values: new Float32Array([1.5]),
    })
  );
  return polyData;
}

it.each(['ASCII', 'BINARY'])(
  'vtkXMLPolyDataWriter writes FieldData under PolyData in %s',
  (format) => {
    const writer = vtkXMLPolyDataWriter.newInstance();
    writer.setFormat(vtkXMLWriter.FormatTypes[format]);
    const fileContents = writer.write(polyDataWithFieldData());

    const doc = new DOMParser().parseFromString(fileContents, 'text/xml');
    const fieldData = doc.getElementsByTagName('FieldData');
    expect(fieldData.length).toBe(1);
    expect(fieldData[0].parentNode.nodeName).toBe('PolyData');
  }
);

it('vtkXMLPolyDataReader reads back the FieldData of vtkXMLPolyDataWriter', () => {
  const fileContents = vtkXMLPolyDataWriter
    .newInstance()
    .write(polyDataWithFieldData());

  const reader = vtkXMLPolyDataReader.newInstance();
  reader.parseAsArrayBuffer(new TextEncoder().encode(fileContents));
  const time = reader.getOutputData().getFieldData().getArrayByName('time');

  expect(Array.from(time.getData())).toEqual([1.5]);
});

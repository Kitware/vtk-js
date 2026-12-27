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

it.each([
  ['binary', 'vtkZLibDataCompressor'],
  ['binary', null],
  ['appended', 'vtkZLibDataCompressor'],
  ['appended', null],
])(
  'vtkXMLPolyDataWriter round trips %s data with compressor %s',
  (format, compressor) => {
    const points = [0, 0, 0, 1, 0, 0, 0, 1, 0];
    const polyData = vtkPolyData.newInstance();
    polyData.getPoints().setData(new Float32Array(points), 3);
    polyData.getPolys().setData(new Uint32Array([3, 0, 1, 2]));
    polyData.getPointData().setScalars(
      vtkDataArray.newInstance({
        name: 'scalars',
        values: new Float64Array([0.5, -1.25, 3]),
      })
    );

    const writer = vtkXMLPolyDataWriter.newInstance({ blockSize: 16 });
    writer.setFormat(format);
    writer.setCompressor(compressor);
    const fileContents = writer.write(polyData);

    expect(writer.getFormat()).toBe(format);
    expect(fileContents.includes('compressor=')).toBe(!!compressor);
    expect(fileContents.includes('<AppendedData encoding="base64">_')).toBe(
      format === vtkXMLWriter.FormatTypes.APPENDED
    );
    expect(writer.write(polyData)).toBe(fileContents);

    const reader = vtkXMLPolyDataReader.newInstance();
    reader.parseAsArrayBuffer(new TextEncoder().encode(fileContents).buffer);
    const output = reader.getOutputData();

    expect(Array.from(output.getPoints().getData())).toEqual(points);
    expect(Array.from(output.getPolys().getData())).toEqual([3, 0, 1, 2]);
    expect(Array.from(output.getPointData().getScalars().getData())).toEqual([
      0.5, -1.25, 3,
    ]);
  }
);

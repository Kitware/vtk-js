import { it, expect } from 'vitest';
import vtkXMLImageDataReader from 'vtk.js/Sources/IO/XML/XMLImageDataReader';
import vtkMath from 'vtk.js/Sources/Common/Core/Math';

it('Test XML data is read correctly', () => {
  const expectedOrigin = [10, 20, 30];
  const expectedSpacing = [0.5, 1.5, 2.0];
  const expectedDirection = [-1, 0, 0, 0, 1, 0, 0, 0, -1];

  const fileContent = `
  <?xml version="1.0"?>
  <VTKFile type="ImageData" version="0.1" byte_order="LittleEndian" header_type="UInt32" compressor="vtkZLibDataCompressor">
    <ImageData WholeExtent="0 -1 0 -1 0 -1" Origin="10 20 30" Spacing="0.5 1.5 2.0" Direction="-1 0 0 0 1 0 0 0 -1">
      <Piece Extent="0 -1 0 -1 0 -1"                                                    >
        <PointData>
        </PointData>
        <CellData>
        </CellData>
    </Piece>
  </ImageData>
  <AppendedData encoding="base64">
   _
  </AppendedData>
  </VTKFile>
  `;

  const enc = new TextEncoder();
  const arrayBuffer = enc.encode(fileContent);

  const reader = vtkXMLImageDataReader.newInstance();

  reader.parseAsArrayBuffer(arrayBuffer);
  const imageData = reader.getOutputData();

  expect(
    vtkMath.areEquals(imageData.getOrigin(), expectedOrigin),
    'Make sure the origin is correct.'
  ).toBeTruthy();

  expect(
    vtkMath.areEquals(imageData.getSpacing(), expectedSpacing),
    'Make sure the spacing is correct.'
  ).toBeTruthy();

  expect(
    vtkMath.areEquals(imageData.getDirection(), expectedDirection),
    'Make sure the direction is correct.'
  ).toBeTruthy();
});

it('Test XML data is read when Direction attribute not present', () => {
  const expectedOrigin = [10, 20, 30];
  const expectedSpacing = [1, 2, 3];

  const fileContent = `
  <?xml version="1.0"?>
  <VTKFile type="ImageData" version="0.1" byte_order="LittleEndian" header_type="UInt32" compressor="vtkZLibDataCompressor">
    <ImageData WholeExtent="0 -1 0 -1 0 -1" Origin="10 20 30" Spacing="1 2 3">
      <Piece Extent="0 -1 0 -1 0 -1"                                                    >
        <PointData>
        </PointData>
        <CellData>
        </CellData>
    </Piece>
  </ImageData>
  <AppendedData encoding="base64">
   _
  </AppendedData>
  </VTKFile>
  `;

  const enc = new TextEncoder();
  const arrayBuffer = enc.encode(fileContent);

  const reader = vtkXMLImageDataReader.newInstance();

  reader.parseAsArrayBuffer(arrayBuffer);
  const imageData = reader.getOutputData();

  expect(
    vtkMath.areEquals(imageData.getOrigin(), expectedOrigin),
    'Make sure the origin is correct.'
  ).toBeTruthy();

  expect(
    vtkMath.areEquals(imageData.getSpacing(), expectedSpacing),
    'Make sure the spacing is correct.'
  ).toBeTruthy();
});

it('Test XML uncompressed binary Float64 data with a UInt32 header', () => {
  // Written by VTK 9.7 with SetDataModeToBinary() and SetCompressorTypeToNone().
  // The 4-byte header leaves the Float64 values off an 8-byte boundary.
  const fileContent = `<?xml version="1.0"?>
<VTKFile type="ImageData" version="0.1" byte_order="LittleEndian" header_type="UInt32">
  <ImageData WholeExtent="0 2 0 0 0 0" Origin="0 0 0" Spacing="1 1 1" Direction="1 0 0 0 1 0 0 0 1">
  <Piece Extent="0 2 0 0 0 0">
    <PointData>
      <DataArray type="Float64" Name="f64" format="binary" RangeMin="-1.25" RangeMax="3">
        GAAAAAAAAAAAAOA/AAAAAAAA9L8AAAAAAAAIQA==
      </DataArray>
      <DataArray type="Int64" Name="i64" format="binary" RangeMin="-7" RangeMax="2147483647">
        GAAAAPn/////////AAAAAAAAAAD///9/AAAAAA==
      </DataArray>
    </PointData>
    <CellData>
    </CellData>
  </Piece>
  </ImageData>
</VTKFile>
`;

  const reader = vtkXMLImageDataReader.newInstance();
  reader.parseAsArrayBuffer(new TextEncoder().encode(fileContent));
  const pointData = reader.getOutputData().getPointData();

  expect(Array.from(pointData.getArrayByName('f64').getData())).toEqual([
    0.5, -1.25, 3,
  ]);
  expect(Array.from(pointData.getArrayByName('i64').getData())).toEqual([
    -7, 0, 2147483647,
  ]);
});

it('Test raw appended data ending with a newline byte is read in full', () => {
  // Raw appended data as written by VTK: a UInt32 byte count, then the values.
  // The last value is 10, the same byte as '\n'.
  const head = `<VTKFile type="ImageData" version="0.1" byte_order="LittleEndian" header_type="UInt32">
  <ImageData WholeExtent="0 3 0 0 0 0" Origin="0 0 0" Spacing="1 1 1">
    <Piece Extent="0 3 0 0 0 0">
      <PointData Scalars="labels">
        <DataArray type="UInt8" Name="labels" format="appended" offset="0" />
      </PointData>
      <CellData>
      </CellData>
    </Piece>
  </ImageData>
  <AppendedData encoding="raw">
   _`;
  const tail = '\n  </AppendedData>\n</VTKFile>\n';
  const values = [0, 1, 2, 10];

  const enc = new TextEncoder();
  const headBytes = enc.encode(head);
  const tailBytes = enc.encode(tail);
  const data = new Uint8Array([4, 0, 0, 0, ...values]);
  const fileBytes = new Uint8Array(
    headBytes.length + data.length + tailBytes.length
  );
  fileBytes.set(headBytes, 0);
  fileBytes.set(data, headBytes.length);
  fileBytes.set(tailBytes, headBytes.length + data.length);

  const reader = vtkXMLImageDataReader.newInstance();
  reader.parseAsArrayBuffer(fileBytes.buffer);
  const scalars = reader.getOutputData().getPointData().getScalars();

  expect(Array.from(scalars.getData())).toEqual(values);
});

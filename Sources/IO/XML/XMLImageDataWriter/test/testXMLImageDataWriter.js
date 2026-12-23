import { it, expect } from 'vitest';
import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import vtkImageDataWriter from 'vtk.js/Sources/IO/XML/XMLImageDataWriter';
import vtkXMLImageDataReader from 'vtk.js/Sources/IO/XML/XMLImageDataReader';
import vtkImageData from 'vtk.js/Sources/Common/DataModel/ImageData';

it('Test XML writer file content', () => {
  const expectedSubstring =
    '<ImageData WholeExtent="0 -1 0 -1 0 -1" Origin="10 20 30" Spacing="1 2 3" Direction="-1 0 0 0 1 0 0 0 -1">';

  const imageData = vtkImageData.newInstance();
  imageData.setOrigin([10, 20, 30]);
  imageData.setSpacing([1, 2, 3]);
  imageData.setDirection([-1, 0, 0, 0, 1, 0, 0, 0, -1]);

  const writer = vtkImageDataWriter.newInstance();
  const fileContents = writer.write(imageData);

  expect(
    fileContents.includes(expectedSubstring),
    'Make sure the XML file generated is correct.'
  ).toBeTruthy();
});

it.each(['vtkZLibDataCompressor', null])(
  'vtkXMLImageDataWriter round trips appended data with compressor %s',
  (compressor) => {
    const values = [0, 1, 2, 3, 4, 5, 6, 10];
    const imageData = vtkImageData.newInstance();
    imageData.setDimensions(2, 2, 2);
    imageData.getPointData().setScalars(
      vtkDataArray.newInstance({
        name: 'scalars',
        values: new Uint8Array(values),
      })
    );

    const writer = vtkImageDataWriter.newInstance({
      format: 'appended',
      compressor,
    });
    const fileContents = writer.write(imageData);

    const reader = vtkXMLImageDataReader.newInstance();
    reader.parseAsArrayBuffer(new TextEncoder().encode(fileContents).buffer);
    const scalars = reader.getOutputData().getPointData().getScalars();

    expect(Array.from(scalars.getData())).toEqual(values);
  }
);

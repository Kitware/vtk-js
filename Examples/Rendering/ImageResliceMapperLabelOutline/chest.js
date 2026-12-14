import vtkResourceLoader from '@kitware/vtk.js/IO/Core/ResourceLoader';
import vtkLiteHttpDataAccessHelper from '@kitware/vtk.js/IO/Core/DataAccessHelper/LiteHttpDataAccessHelper';
import vtkITKHelper from '@kitware/vtk.js/Common/DataModel/ITKHelper';
import { unzipSync } from 'fflate';

// Both layouts use the original covid-lungs.zip DICOM series from Kitware.
export async function loadCT() {
  const [, zip] = await Promise.all([
    vtkResourceLoader.loadScript(
      'https://cdn.jsdelivr.net/npm/itk-wasm@1.0.0-b.8/dist/umd/itk-wasm.js'
    ),
    vtkLiteHttpDataAccessHelper.fetchBinary(
      'https://data.kitware.com/api/v1/item/6462789f546d74240b93fab3/download'
    ),
  ]);
  const files = unzipSync(new Uint8Array(zip));
  const slices = Object.keys(files)
    .filter((name) => name.endsWith('.dcm'))
    .map((name) => files[name].buffer);
  const { image, webWorker } =
    await window.itk.readImageDICOMArrayBufferSeries(slices);
  webWorker?.terminate();
  return vtkITKHelper.convertItkToVtkImage(image);
}

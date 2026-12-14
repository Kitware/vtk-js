import { expect, it, vi } from 'vitest';
import testUtils from 'vtk.js/Sources/Testing/testUtils';
import { createTrackedRenderView } from 'vtk.js/Sources/Testing/renderTestUtils';
import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import vtkImageData from 'vtk.js/Sources/Common/DataModel/ImageData';
import vtkPlane from 'vtk.js/Sources/Common/DataModel/Plane';
import vtkImageResliceMapper from 'vtk.js/Sources/Rendering/Core/ImageResliceMapper';
import vtkImageSlice from 'vtk.js/Sources/Rendering/Core/ImageSlice';
import vtkVolume from 'vtk.js/Sources/Rendering/Core/Volume';
import vtkVolumeMapper from 'vtk.js/Sources/Rendering/Core/VolumeMapper';

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'patches reslice textures without a range scan or a second upload on navigation',
  () => {
    const gc = testUtils.createGarbageCollector();
    const { renderer, renderWindow, view } = createTrackedRenderView(gc);
    const gl = view.getContext();
    const image = gc.registerResource(vtkImageData.newInstance());
    image.setDimensions(8, 8, 8);
    const values = new Uint8Array(8 ** 3).fill(2);
    const scalars = gc.registerResource(vtkDataArray.newInstance({ values }));
    image.getPointData().setScalars(scalars);
    const plane = gc.registerResource(vtkPlane.newInstance());
    plane.setNormal(0, 0, 1);
    const mapper = gc.registerResource(vtkImageResliceMapper.newInstance());
    mapper.setInputData(image);
    mapper.setSlicePlane(plane);
    const actor = gc.registerResource(vtkImageSlice.newInstance());
    actor.setMapper(mapper);
    const property = actor.getProperty();
    const extent = [1, 1, 0, 0, 0, 0];
    // The producer can start editing before the first render.
    property.setUpdatedExtents([extent]);
    renderer.addActor(actor);
    renderer.resetCamera();
    renderWindow.render();
    const texture = () => view.getGraphicsResourceForObject(scalars).oglObject;
    const first = texture();
    expect(first.getHandle()).toBeTruthy();
    expect(property.getUpdatedExtents()).toEqual([]);

    const patch = vi.spyOn(gl, 'texSubImage3D');
    const upload = vi.spyOn(gl, 'texImage3D');
    values[1] = 9;
    scalars.dataChange();
    property.setUpdatedExtents([extent]);
    values[6] = 5;
    scalars.dataChange();
    property.setUpdatedExtents([[6, 6, 0, 0, 0, 0]]);
    renderWindow.render();
    expect(scalars.getRanges(false)).toBeNull();
    expect(patch.mock.calls.map((args) => args.slice(2, 8))).toEqual([
      [1, 0, 0, 1, 1, 1],
      [6, 0, 0, 1, 1, 1],
    ]);
    expect(property.getUpdatedExtents()).toEqual([]);
    plane.setOrigin(0, 0, 1);
    renderWindow.render();
    expect(texture()).toBe(first);
    expect(patch).toHaveBeenCalledTimes(2);
    expect(upload).not.toHaveBeenCalled();
    expect(scalars.getRanges(false)).toBeNull();

    // A projection using the same texture needs the actual scalar range.
    const volume = gc.registerResource(vtkVolume.newInstance());
    const projection = gc.registerResource(vtkVolumeMapper.newInstance());
    projection.setInputData(image);
    projection.setBlendModeToMaximumIntensity();
    volume.setMapper(projection);
    renderer.addVolume(volume);
    renderer.resetCamera();
    renderWindow.render();
    expect(
      view.getViewNodeFor(projection).get('scalarTextures').scalarTextures[0]
    ).toBe(first);
    expect(texture()).toBe(first);
    const info = first.getVolumeInfo();
    expect(info.scale).toEqual([255]);
    expect(info.dataComputedScale).toEqual([7]);
    expect(info.dataComputedOffset).toEqual([2]);
    expect(scalars.getRange()).toEqual([2, 9]);
    values[1] = 2;
    values[6] = 2;
    scalars.dataChange();
    property.setUpdatedExtents([[1, 6, 0, 0, 0, 0]]);
    renderWindow.render();
    expect(texture()).toBe(first);
    expect(texture().getVolumeInfo().dataComputedScale).toEqual([1]);
    expect(gl.getError()).toBe(gl.NO_ERROR);
    gc.releaseResources();
  }
);

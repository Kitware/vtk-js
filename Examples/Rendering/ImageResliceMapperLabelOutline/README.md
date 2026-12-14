# Smooth labelmap outlines on a chest CT

Run `npm run example -- ImageResliceMapperLabelOutline`. The example downloads Kitware's public chest CT and reads the DICOM series in the browser with itk-wasm.

The plane widget starts on a coronal cut through the original geometric labels. Move **Smoothing** to zero to see the voxel edges. Choose **Brush and 4 views** to compare the same slice with and without smoothing. The comparison also has a threshold mask computed from this CT for illustration and an empty mask for painting.

## Enable smoothing

Use a single-component label image with nearest-neighbor interpolation. In the CT example, the labelmap is the second mapper input and each input has an independent property.

```js
const labels = actor.getProperty(1);
labels.setInterpolationTypeToNearest();
labels.setUseLabelOutline(true);
labels.setLabelOutlineSmoothing(0.8);
renderWindow.render();
```

For a standalone labelmap, use `actor.getProperty()`. Keep dependent components enabled for vtkImageMapper by leaving `independentComponents` at its default of false. The default strength is zero. Positive values up to one increase smoothing. The fill follows the same boundary as the stroke. Configure thickness, color and opacity as usual. For smooth fill alone, set the outline thickness to `[0]` and leave label outlines enabled.

The WebGL shader compares votes for the original discrete labels in a 6 × 6 neighborhood. It reduces smoothing near thin features. Displayed boundaries can move with strength and zoom. Use the original voxels for picking, measurements and export. Set strength to zero to check exact voxel membership. Use thin strokes for comparisons. A broad outline can have a different apparent thickness from the standard voxel outline because the shader estimates distance from the local neighborhood.

This option applies to vtkImageMapper slices and vtkImageResliceMapper planes aligned with the label grid. Slabs, curved and oblique reslices, linear label sampling, and neighborhoods containing more than four distinct values including background use standard rendering. WebGPU ignores the option.

## Edit and compare

Open the example with `?views=4&sample=lungs`, `?views=4&sample=official`, or `?views=2&sample=blank`. Drag in any pane to paint. Select a label with 1, 2 or 3. Right-drag to erase, Shift-drag to pan and scroll to zoom. Escape cancels an active stroke. Undo and redo are shared across the views of each mask.

Each visible view receives the same changed voxel extent before it renders. For a single brush update in an application, write the new values into the scalar array, then notify the views.

```js
scalars.dataChange();
for (const { labelProperty, renderWindow } of views) {
  labelProperty.setUpdatedExtents([[xMin, xMax, yMin, yMax, zMin, zMax]]);
  renderWindow.render();
}
```

Extents include both endpoints. Include every changed voxel since the last render. Omit the extent for a complete replacement. **Time GPU** measures the median of 21 redraws per axial pane after warmup on browsers with WebGL timer queries. It excludes brush input processing and screen presentation.

import { vtkObject } from '../../../interfaces';
import { Extent, Nullable } from '../../../types';
import vtkColorTransferFunction from '../ColorTransferFunction';
import vtkPiecewiseFunction from '../../../Common/DataModel/PiecewiseFunction';
import { InterpolationType } from './Constants';

interface IComponentData {
  piecewiseFunction: number;
  componentWeight: number;
}

export interface IImagePropertyInitialValues {
  independentComponents?: boolean;
  interpolationType?: InterpolationType;
  colorWindow?: number;
  colorLevel?: number;
  ambient?: number;
  diffuse?: number;
  opacity?: number;
  componentData?: IComponentData[];
  useLookupTableScalarRange?: boolean;
  useLabelOutline?: boolean;
  labelOutlineSmoothing?: number;
  labelOutlineThickness?: number | number[];
  labelOutlineOpacity?: number | number[];
}

export interface vtkImageProperty extends vtkObject {
  /**
   * Get the lighting coefficient.
   * @default 1.0
   */
  getAmbient(): number;

  /**
   * Get the level value for window/level.
   * @default 127.5
   */
  getColorLevel(): number;

  /**
   * Get the window value for window/level.
   * @default 255
   */
  getColorWindow(): number;

  /**
   *
   * @param {Number} index
   */
  getComponentWeight(index: number): number;

  /**
   * Get the diffuse lighting coefficient.
   * @default 1.0
   */
  getDiffuse(): number;

  /**
   *
   * @default false
   */
  getIndependentComponents(): boolean;

  /**
   * Get the interpolation type
   */
  getInterpolationType(): InterpolationType;

  /**
   * Get the interpolation type as a string
   */
  getInterpolationTypeAsString(): string;

  /**
   * Get the opacity of the object.
   * @default 1.0
   */
  getOpacity(): number;

  /**
   * Get the component weighting function.
   * @param {Number} [idx]
   */
  getPiecewiseFunction(idx?: number): Nullable<vtkPiecewiseFunction>;

  /**
   * Get the currently set RGB transfer function.
   * @param {Number} [idx]
   */
  getRGBTransferFunction(idx?: number): Nullable<vtkColorTransferFunction>;

  /**
   * Alias to get the piecewise function (backwards compatibility)
   * @param {Number} [idx]
   */
  getScalarOpacity(idx?: number): vtkPiecewiseFunction;

  /**
   * Enable label outline rendering.
   * @param {Boolean} useLabelOutline
   */
  setUseLabelOutline(useLabelOutline: boolean): boolean;

  /**
   * Check if label outline rendering.
   */
  getUseLabelOutline(): boolean;

  /**
   * Smooth the displayed outline and fill of a single-component labelmap
   * in WebGL 2. This can move the visible edge. Set the strength to zero
   * to inspect the original voxels. The source label IDs are unchanged.
   *
   * Enable label outlines and nearest-neighbor interpolation on the label
   * property. ImageMapper also requires independent components to be off
   * (the default). ImageResliceMapper supports independent label overlays.
   * Its plane must align with an axis of the label grid. The smoothing
   * footprint accounts for the in-plane spacing, including thick slices.
   * Width is approximate at curves and junctions. More than four labels
   * in the filter, oblique or curved slices, slabs and WebGPU use native
   * rendering. Wide outlines on zoomed-out ImageMapper views use a bounded
   * sample grid. Small features between samples can lose their outline.
   *
   * @example
   * ```js
   * const labels = actor.getProperty(1); // label overlay on input 1
   * labels.setInterpolationTypeToNearest();
   * labels.setUseLabelOutline(true);
   * labels.setLabelOutlineSmoothing(0.8);
   * ```
   * @param strength Smoothing strength clamped to [0, 1]. Defaults to 0 (off).
   */
  setLabelOutlineSmoothing(strength: number): boolean;
  /** Get the current label outline smoothing strength. */
  getLabelOutlineSmoothing(): number;

  /**
   * Set opacity of the label outline.
   *
   * Opacity must be between 0 and 1.
   * If the given opacity is a number, the opacity will apply to all outline segments.
   * If the given opacity is an array of numbers, each opacity value will apply to the
   * label equal to the opacity value's index + 1. (This is the same behavior as setLabelOutlineThickness).
   *
   * @param {Number | Number[]} opacity
   */
  setLabelOutlineOpacity(opacity: number | number[]): boolean;

  /**
   * Get the 0 to 1 opacity of the label outline.
   */
  getLabelOutlineOpacity(): number | number[];

  /**
   * gets the label outline thickness
   */
  getLabelOutlineThickness(): number;

  /**
   * Get the label outline thickness array by reference.
   * This returns the actual internal array, not a copy.
   */
  getLabelOutlineThicknessByReference(): number[];

  /**
   * It will set the label outline thickness for the labelmaps. It can accept
   * a single number or an array of numbers. If a single number is provided,
   * it will be used for all the segments. If an array is provided, it indicates
   * the thickness for each segment index. For instance if you have a labelmap
   * with 3 segments (0: background 1: liver 2: tumor), you can set the thickness
   * to [2,4] to have a thicker outline for the tumor (thickness 4).
   * ImageMapper measures thickness in screen pixels. ImageResliceMapper
   * measures it in units of the smallest label voxel spacing. The first
   * array value supplies the default thickness for unspecified labels.
   *
   * @param {Number | Number[]} labelOutlineThickness
   */
  setLabelOutlineThickness(labelOutlineThickness: number | number[]): boolean;

  /**
   * Set the label outline thickness from an array.
   * @param {Number[]} labelOutlineThickness
   */
  setLabelOutlineThicknessFrom(labelOutlineThickness: number[]): void;

  /**
   * Set the ambient lighting coefficient.
   * @param {Number} ambient The ambient lighting coefficient.
   */
  setAmbient(ambient: number): boolean;

  /**
   * Set the level value for window/level.
   * @param {Number} colorLevel The level value for window/level.
   */
  setColorLevel(colorLevel: number): boolean;

  /**
   * Set the window value for window/level.
   * @param {Number} colorWindow The window value for window/level.
   */
  setColorWindow(colorWindow: number): boolean;

  /**
   *
   * @param {Number} index
   * @param {Number} value
   */
  setComponentWeight(index: number, value: number): boolean;

  /**
   * Set the diffuse lighting coefficient.
   * @param {Number} diffuse  The diffuse lighting coefficient.
   */
  setDiffuse(diffuse: number): boolean;

  /**
   *
   * @param {Boolean} independentComponents
   */
  setIndependentComponents(independentComponents: boolean): boolean;

  /**
   * Set the interpolation type.
   * @param {InterpolationType} interpolationType The interpolation type.
   */
  setInterpolationType(interpolationType: InterpolationType): boolean;

  /**
   * Set `interpolationType` to `InterpolationType.LINEAR`.
   */
  setInterpolationTypeToLinear(): boolean;

  /**
   * Set `interpolationType` to `InterpolationType.NEAREST`.
   */
  setInterpolationTypeToNearest(): boolean;

  /**
   * Set the opacity of the object
   * @param {Number} opacity The opacity value.
   */
  setOpacity(opacity: number): boolean;

  /**
   * Set the piecewise function
   * @param {Number} index
   * @param {vtkPiecewiseFunction} func
   */
  setPiecewiseFunction(
    index: number,
    func: Nullable<vtkPiecewiseFunction>
  ): boolean;

  /**
   * Set the color of a volume to an RGB transfer function
   * @param {Number} index
   * @param {vtkColorTransferFunction} func
   */
  setRGBTransferFunction(
    index: number,
    func: Nullable<vtkColorTransferFunction>
  ): boolean;

  /**
   * Alias to set the piecewise function
   * @param {Number} index
   * @param {vtkPiecewiseFunction} func
   */
  setScalarOpacity(
    index: number,
    func: Nullable<vtkPiecewiseFunction>
  ): boolean;

  /**
   * Use the range that is set on the lookup table, instead of setting the range from the
   * ColorWindow/ColorLevel settings
   * @default false
   * @param {Boolean} useLookupTableScalarRange
   */
  setUseLookupTableScalarRange(useLookupTableScalarRange: boolean): boolean;

  /**
   * Check whether the range set on the lookup table is used instead of the
   * range derived from the ColorWindow/ColorLevel settings.
   * @default false
   */
  getUseLookupTableScalarRange(): boolean;

  /**
   * Replace the regions to upload on the next render. Call scalars.dataChange()
   * after editing the array. Supply all changed regions to each property that
   * displays it. An empty list requests a full upload of changed data.
   *
   * The OpenGL reslice mapper clips regions to the texture bounds before
   * computing scalar ranges and uploading pixels. If no region intersects
   * a changed volume, it refreshes the whole texture.
   * The mapper clears the list after a successful upload.
   * @param extents Inclusive [xmin, xmax, ymin, ymax, zmin, zmax] bounds.
   */
  setUpdatedExtents(extents: Extent[]): boolean;

  /**
   * Append one changed region without dropping edits made since the last
   * render. Useful when a linked view can skip a frame. Copies the bounds.
   * For example, after each brush edit, mark the scalar data as changed
   * and queue the edit on every property that displays the same labelmap.
   * @example
   * ```js
   * scalars.dataChange();
   * for (const property of labelProperties) {
   *   property.addUpdatedExtent([xmin, xmax, ymin, ymax, zmin, zmax]);
   * }
   * ```
   * @returns True if the region was added to the pending list.
   */
  addUpdatedExtent(extent: Extent): boolean;

  /** Get the regions awaiting upload. Treat the returned list as read-only. */
  getUpdatedExtents(): Extent[];
}

/**
 * Method use to decorate a given object (publicAPI+model) with vtkImageProperty characteristics.
 *
 * @param publicAPI object on which methods will be bounds (public)
 * @param model object on which data structure will be bounds (protected)
 * @param {IImagePropertyInitialValues} [initialValues] (default: {})
 */
export function extend(
  publicAPI: object,
  model: object,
  initialValues?: IImagePropertyInitialValues
): void;

/**
 * Method use to create a new instance of vtkImageProperty
 * @param {IImagePropertyInitialValues} [initialValues] for pre-setting some of its content
 */
export function newInstance(
  initialValues?: IImagePropertyInitialValues
): vtkImageProperty;

/**
 * vtkImageProperty provides 2D image display support for vtk.
 * It can be associated with a vtkImageSlice prop and placed within a Renderer.
 *
 * This class resolves coincident topology with the same methods as vtkMapper.
 */
export declare const vtkImageProperty: {
  newInstance: typeof newInstance;
  extend: typeof extend;
};
export default vtkImageProperty;

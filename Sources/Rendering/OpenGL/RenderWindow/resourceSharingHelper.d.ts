import vtkImageData from '../../../Common/DataModel/ImageData';
import vtkDataArray from '../../../Common/Core/DataArray';
import { vtkObject } from '../../../interfaces';
import { vtkImageProperty } from '../../Core/ImageProperty';
import { vtkVolumeProperty } from '../../Core/VolumeProperty';
import { vtkOpenGLTexture } from '../Texture';
import { vtkOpenGLRenderWindow } from '../RenderWindow';

/**
 * Compute and return a hash than can be used for caching resources
 *
 * @param transferFunction The transfer function, it can be any vtkObject, but is usually a vtkTransferFunction
 * @param useIndependentComponents A boolean taken from the image or volume property, using getIndependentComponents()
 * @param numberOfComponents Taken from the data array, using getNumberOfComponents()
 */
export function getTransferFunctionsHash(
  transferFunctions: (vtkObject | null | undefined)[],
  useIndependentComponents: boolean,
  numberOfComponents: number
): string;

/**
 * Compute and return a hash than can be used for caching resources
 *
 * @param image The image data that contains the scalars
 * @param scalars The scalars used for rendering
 */
export function getImageDataHash(
  image: vtkImageData,
  scalars: vtkDataArray
): string;

/**
 * Record that vtk.js uploaded the scalars to a texture. `updateScalarTexture()`
 * can replace such a texture by one of another precision. It does that itself
 * for the textures it creates.
 *
 * @param texture The texture that holds the scalars
 * @param scalars The scalars in their current data type
 */
export function trackScalarTexture(
  texture: vtkOpenGLTexture,
  scalars: vtkDataArray
): void;

/**
 * Whether a mapper can draw a texture that it got from `updateScalarTexture()`
 * again, as long as the scalars of the image have not changed since.
 *
 * It cannot after a release of the graphics resources, or once the scalars have
 * another texture that suits every mapper, for example one that an application
 * registered for them.
 *
 * @param openGLRenderWindow The render window that owns the shared texture
 * @param imageData The image data that contains the scalars
 * @param texture The texture that the mapper drew last
 */
export function canReuseScalarTexture(
  openGLRenderWindow: vtkOpenGLRenderWindow,
  imageData: vtkImageData,
  texture?: vtkOpenGLTexture | null
): boolean;

/**
 * Return the graphics resource of the scalar texture that a mapper shares with
 * other mappers, uploading the texture if needed, and register it in the render
 * window with the current hash.
 *
 * Pending updated extents of the property are consumed. They have to cover every
 * change since the scalars were last requested for this render window, and patch
 * the textures that were current then. A texture that is missing, was outdated
 * then or was made for another data type is uploaded as a whole.
 *
 * Callers sharing the scalars get the most accurate storage any of them needs.
 * A half float texture is uploaded again at exact storage when a caller does
 * not prefer size over accuracy and half float would lose precision. A texture
 * that an application registered for the scalars itself, with the hash of
 * `getImageDataHash()`, is never replaced for its precision.
 *
 * A device may not filter exact storage. The texture of the scalars is then half
 * float where half float does not clamp them. Callers that sample nearest and do
 * not prefer size over accuracy share a second, exact texture, unless the first
 * one is exact already. Once there is a second one, it also serves callers that
 * sample nearest and prefer size.
 *
 * @param options.openGLRenderWindow The render window that owns the shared texture
 * @param options.imageData The image data that contains the scalars
 * @param options.property The property holding pending updated extents and the interpolation type
 * @param options.preferSizeOverAccuracy Whether this caller accepts half float storage that loses precision
 * @param options.samplesNearest Whether this caller never filters the texture. Defaults to the interpolation type of the property
 * @returns The resource as the render window holds it. The caller has to register as a user of its core object, which is not always the scalars. A later call can replace its texture
 */
export function updateScalarTexture(options: {
  openGLRenderWindow: vtkOpenGLRenderWindow;
  imageData: vtkImageData;
  property?: vtkImageProperty | vtkVolumeProperty;
  preferSizeOverAccuracy?: boolean;
  samplesNearest?: boolean;
}): { coreObject: object; oglObject: vtkOpenGLTexture; hash: string };

declare const defaultExport: {
  getTransferFunctionsHash: typeof getTransferFunctionsHash;
  getImageDataHash: typeof getImageDataHash;
  trackScalarTexture: typeof trackScalarTexture;
  canReuseScalarTexture: typeof canReuseScalarTexture;
  updateScalarTexture: typeof updateScalarTexture;
};

export default defaultExport;

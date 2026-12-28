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
 * Return the shared scalar texture of an image, uploading it if needed, and
 * register it in the render window with the current hash.
 *
 * Pending updated extents of the property are consumed: they patch the shared
 * texture when one exists for the data type of the scalars, otherwise the whole
 * image is uploaded.
 *
 * Callers sharing the scalars get the most accurate storage any of them needs.
 * A half float texture is uploaded again as a whole when the scalars leave
 * [-2048, 2048], or the half float range for a caller that prefers size over
 * accuracy. A texture that an application registered is drawn as it is.
 *
 * @param options.openGLRenderWindow The render window that owns the shared texture
 * @param options.imageData The image data that contains the scalars
 * @param options.property The property holding pending updated extents
 * @param options.preferSizeOverAccuracy Whether this caller accepts half float storage that loses precision
 */
export function updateScalarTexture(options: {
  openGLRenderWindow: vtkOpenGLRenderWindow;
  imageData: vtkImageData;
  property?: vtkImageProperty | vtkVolumeProperty;
  preferSizeOverAccuracy?: boolean;
}): vtkOpenGLTexture;

declare const defaultExport: {
  getTransferFunctionsHash: typeof getTransferFunctionsHash;
  getImageDataHash: typeof getImageDataHash;
  updateScalarTexture: typeof updateScalarTexture;
};

export default defaultExport;

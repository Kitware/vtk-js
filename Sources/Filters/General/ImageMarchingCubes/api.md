## Introduction

vtkImageMarchingCubes - isocontour a volume

Given a specified contour value, generate a isosurface using the
Marching Cubes algorithm.

## Public API

### contourValue

Set/Get the isocontour value.

### computeNormals

Enable/disable the computing of point normals from the scalar field.
This tends to produce more pleasing visual results but takes
additional computation.

### mergePoints

As triangles forming the isosurface are generated, indicate whether
conincident points are to be merged. Merging produces watertight surfaces
at the cost of additional memory and computation.

### applyDirection

Enable/disable rotating the points and the normals of the isosurface by the
direction of the input image. It is off by default: the isosurface is then
aligned with the image axes (origin + index * spacing).

### buildDirectionMatrix(imageData)

Static function that returns the matrix rotating around the origin of the
image by its direction. It takes an isosurface generated with applyDirection
off to world coordinates, for example with `actor.setUserMatrix()`.

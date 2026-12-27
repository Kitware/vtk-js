import { it, expect } from 'vitest';
import vtkPolyDataReader from 'vtk.js/Sources/IO/Legacy/PolyDataReader';

const POINTS = ['0 0 0', '1 0 0', '1 1 0', '0 1 0'];

it.each([
  [1, 3],
  [2, 3],
  [2, 4],
  [3, 4],
])(
  'PolyDataReader: reads %i-component TEXTURE_COORDINATES of %i points',
  (nbComponents, nbPoints) => {
    const tuples = Array.from({ length: nbPoints }, (_, i) =>
      Array.from({ length: nbComponents }, (__, j) => i + j / 4)
    );
    const reader = vtkPolyDataReader.newInstance();
    reader.parseAsText(`# vtk DataFile Version 3.0
texture coordinates
ASCII
DATASET POLYDATA
POINTS ${nbPoints} float
${POINTS.slice(0, nbPoints).join('\n')}
POINT_DATA ${nbPoints}
TEXTURE_COORDINATES tc ${nbComponents} float
${tuples.map((tuple) => tuple.join(' ')).join('\n')}
`);

    const tcoords = reader.getOutputData().getPointData().getTCoords();
    expect(tcoords.getName()).toBe('tc');
    expect(tcoords.getNumberOfComponents()).toBe(nbComponents);
    expect(tcoords.getNumberOfTuples()).toBe(nbPoints);
    expect(Array.from(tcoords.getData())).toEqual(tuples.flat());
  }
);

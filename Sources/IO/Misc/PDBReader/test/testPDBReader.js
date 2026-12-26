import { it, expect } from 'vitest';
import vtkPDBReader from 'vtk.js/Sources/IO/Misc/PDBReader';

function readAtomicNumbers(lines) {
  const reader = vtkPDBReader.newInstance();
  reader.parseAsText([...lines, 'END', ''].join('\n'));
  return Array.from(reader.getOutputData().getAtoms().elements.number);
}

it('vtkPDBReader reads two-letter element symbols in any case', () => {
  expect(
    readAtomicNumbers([
      'HETATM 4431 FE   HEM A 142      18.362  18.488  23.755  1.00 18.07          FE  ',
      'HETATM 4432 FE   HEM A 142      18.362  18.488  23.755  1.00 18.07          Fe  ',
      'HETATM 4433 ZN    ZN A 143      10.120  11.340  12.560  1.00 15.00          ZN  ',
    ])
  ).toEqual([26, 26, 30]);
});

it('vtkPDBReader tells an alpha carbon from a calcium', () => {
  expect(
    readAtomicNumbers([
      'ATOM      2  CA  VAL A   1       7.254  19.595  17.202  1.00  6.00           C  ',
      'HETATM 1002 CA    CA A 201       9.120  12.340  15.560  1.00 10.00          CA  ',
    ])
  ).toEqual([6, 20]);
});

it('vtkPDBReader uses the atom name when there is no element symbol', () => {
  expect(
    readAtomicNumbers([
      'HETATM    1  N1  CFF     1       1.047   0.000  -1.312  1.00  0.00              ',
      'HETATM    2  C2  CFF     1       2.047   0.000  -1.312  1.00  0.00',
    ])
  ).toEqual([7, 6]);
});

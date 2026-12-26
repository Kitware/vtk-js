import { it, expect } from 'vitest';
import vtkTGAReader from 'vtk.js/Sources/IO/Image/TGAReader';
import Constants from 'vtk.js/Sources/IO/Image/TGAReader/Constants';

const {
  TYPE_INDEXED,
  TYPE_RGB,
  TYPE_GREY,
  TYPE_RLE_INDEXED,
  TYPE_RLE_RGB,
  TYPE_RLE_GREY,
} = Constants;

// Colors are stored as blue, green, red
const RED = [0, 0, 255];
const GREEN = [0, 255, 0];
const BLUE = [255, 0, 0];

// Reads a 4x2 image and returns its RGBA values
function readPixels(imageType, pixelSize, body, paletteLength = 0) {
  const header = new Uint8Array(18);
  header[1] = paletteLength ? 1 : 0;
  header[2] = imageType;
  header[5] = paletteLength;
  header[7] = paletteLength ? 24 : 0;
  header[12] = 4;
  header[14] = 2;
  header[16] = pixelSize;

  const reader = vtkTGAReader.newInstance();
  reader.parseAsArrayBuffer(new Uint8Array([...header, ...body]).buffer);
  const scalars = reader.getOutputData().getPointData().getScalars();
  return Array.from(scalars.getData());
}

it('TGAReader: RLE true-color image matches the uncompressed one', () => {
  const raw = [RED, RED, RED, GREEN, BLUE, GREEN, BLUE, BLUE].flat();
  const rle = [
    [0x82, ...RED],
    [0x02, ...GREEN, ...BLUE, ...GREEN],
    [0x81, ...BLUE],
  ].flat();

  const expected = readPixels(TYPE_RGB, 24, raw);
  expect(expected.slice(-4)).toEqual([0, 0, 255, 255]);
  expect(readPixels(TYPE_RLE_RGB, 24, rle)).toEqual(expected);
});

it('TGAReader: RLE indexed image matches the uncompressed one', () => {
  const palette = [RED, GREEN, BLUE].flat();
  const raw = [...palette, 1, 1, 1, 2, 0, 2, 1, 1];
  const rle = [...palette, 0x82, 1, 0x02, 2, 0, 2, 0x81, 1];

  const expected = readPixels(TYPE_INDEXED, 8, raw, 3);
  expect(expected.slice(-4)).toEqual([0, 255, 0, 255]);
  expect(readPixels(TYPE_RLE_INDEXED, 8, rle, 3)).toEqual(expected);
});

it('TGAReader: data after the last RLE pixel is ignored', () => {
  const raw = [10, 10, 10, 10, 20, 30, 40, 50];
  const rle = [0x83, 10, 0x03, 20, 30, 40, 50];
  // TGA 2.0 files end with a 26-byte footer
  const footer = new Uint8Array(26).fill(0xff);

  const expected = readPixels(TYPE_GREY, 8, raw);
  expect(expected.slice(-4)).toEqual([50, 50, 50, 255]);
  expect(readPixels(TYPE_RLE_GREY, 8, [...rle, ...footer])).toEqual(expected);
});

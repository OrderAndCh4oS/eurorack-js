import { afterEach, expect, it, vi } from 'vitest';
import { PREVIEW_UPLOAD_BYTES } from '../../src/js/patches/limits.js';
import { fitPreviewUpload } from '../../src/js/previews/preview-upload.js';

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

const oversized = { size: PREVIEW_UPLOAD_BYTES + 1, type: 'image/png' };

function mockCanvas(encode) {
    const bitmap = { width: 1600, height: 1200, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap));
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage });
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (done, type, quality) {
        done(encode(type, quality, this.width));
    });
    return { bitmap, drawImage };
}

it('preserves the original PNG at the exact upload limit', async () => {
    const png = { ...oversized, size: PREVIEW_UPLOAD_BYTES };
    expect(await fitPreviewUpload(png)).toBe(png);
});

it('falls back to JPEG when WebP yields PNG and retries quality before resizing', async () => {
    const jpeg = { type: 'image/jpeg', size: 1000 };
    const { bitmap, drawImage } = mockCanvas((type, quality) =>
        type === 'image/jpeg' && quality < 0.9 ? jpeg : oversized);
    expect(await fitPreviewUpload(oversized)).toBe(jpeg);
    expect(drawImage).toHaveBeenCalledOnce();
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 1600, 1200);
    expect(bitmap.close).toHaveBeenCalledOnce();
});

it('redraws from the original bitmap at a smaller size if necessary', async () => {
    const webp = { type: 'image/webp', size: 1000 };
    const { bitmap, drawImage } = mockCanvas((type, quality, width) =>
        width < 1600 ? webp : { type, size: oversized.size });
    expect(await fitPreviewUpload(oversized)).toBe(webp);
    expect(drawImage).toHaveBeenLastCalledWith(bitmap, 0, 0, 1200, 900);
});

it('releases the bitmap and rejects failed encodes before upload', async () => {
    const { bitmap } = mockCanvas(() => null);
    await expect(fitPreviewUpload(oversized)).rejects.toThrow('compress');
    expect(bitmap.close).toHaveBeenCalledOnce();
});

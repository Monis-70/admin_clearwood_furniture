import { describe, expect, it } from 'vitest';

import { describeError } from '@/lib/api/error-messages';
import { ApiError } from '@/lib/api/errors';

// The screens get these words through the media API module, and so does this test.
import './api';

const refusal = (status: number, code: string, message: string, details: unknown = null) =>
  new ApiError({ status, code, message, details, requestId: 'req-1', method: 'POST', path: '/x' });

/** Backend Part F's media refusals (B0, ADM-04): [status, code, the API's sentence, details, title, words]. */
const PART_F: readonly (readonly [number, string, string, unknown, string, string])[] = [
  [
    409,
    'MEDIA_CHANGED',
    'Media sofa.jpg changed while its file was being processed.',
    { id: 'med_1', name: 'sofa.jpg' },
    'Changed meanwhile',
    '“sofa.jpg” was changed while its file was being processed, so nothing was saved. Reload it and try again.',
  ],
  [
    409,
    'MEDIA_NOT_STORED',
    'Media sofa.jpg has no stored file.',
    { id: 'med_1', name: 'sofa.jpg' },
    'Never stored',
    '“sofa.jpg” was never stored, so there is nothing to reprocess. Upload the file again.',
  ],
  [
    409,
    'MEDIA_UPLOAD_IN_PROGRESS',
    'This file is already being uploaded.',
    { id: 'med_1', name: 'sofa.jpg' },
    'Already being uploaded',
    'This file is already being uploaded as “sofa.jpg”. Wait a few minutes and look for it in the library; if it is not there, upload it again.',
  ],
  [
    422,
    'MEDIA_UNPROCESSABLE',
    '"sofa.heic" could not be read as an image. Open it in an image editor, save it again as JPEG or PNG, and upload it again.',
    { field: 'files', fileName: 'sofa.heic' },
    'Not a readable image',
    '"sofa.heic" could not be read as an image. Open it in an image editor, save it again as JPEG or PNG, and upload it again.',
  ],
  [
    409,
    'MEDIA_FOLDER_CYCLE',
    'A folder cannot be moved into one of its own sub-folders.',
    { id: 'fld_1', parentId: 'fld_2', field: 'parentId' },
    'A folder cannot go inside itself',
    'A folder cannot be moved into one of its own sub-folders.',
  ],
];

describe('Part F media refusals (B0, ADM-04)', () => {
  it.each(PART_F)('words %i %s for staff', (status, code, sentence, details, title, text) => {
    const shown = describeError(refusal(status, code, sentence, details));
    expect(shown.title).toBe(title);
    expect(shown.message).toBe(text);
  });
});

import { errorDetailText, type ErrorRule } from '@/lib/api/error-messages';

/**
 * The media refusals of backend Part F (eb9130d, 9d5ec28, 32d08ea, dded443; B0, ADM-04), in the
 * handoff's words. Each names the file the server reports (`details.name`); the media API module
 * registers them.
 */
export const MEDIA_ERRORS: Readonly<Record<string, ErrorRule>> = {
  MEDIA_CHANGED: {
    title: 'Changed meanwhile',
    message:
      'This file was changed while it was being processed, so nothing was saved. Reload it and try again.',
    fromDetails: (error) => {
      const name = errorDetailText(error, 'name');
      return name
        ? `“${name}” was changed while its file was being processed, so nothing was saved. Reload it and try again.`
        : null;
    },
    action: 'reload',
    tone: 'warning',
  },
  MEDIA_NOT_STORED: {
    title: 'Never stored',
    message: 'This file was never stored, so there is nothing to reprocess. Upload the file again.',
    fromDetails: (error) => {
      const name = errorDetailText(error, 'name');
      return name
        ? `“${name}” was never stored, so there is nothing to reprocess. Upload the file again.`
        : null;
    },
    tone: 'warning',
  },
  MEDIA_UPLOAD_IN_PROGRESS: {
    title: 'Already being uploaded',
    message:
      'This file is already being uploaded. Wait a few minutes and look for it in the library; if it is not there, upload it again.',
    fromDetails: (error) => {
      const name = errorDetailText(error, 'name');
      return name
        ? `This file is already being uploaded as “${name}”. Wait a few minutes and look for it in the library; if it is not there, upload it again.`
        : null;
    },
    action: 'wait',
    tone: 'info',
  },
  // The API's own sentence names the file and what to do with it.
  MEDIA_UNPROCESSABLE: {
    title: 'Not a readable image',
    useServerMessage: true,
    action: 'fix-input',
  },
  MEDIA_FOLDER_CYCLE: {
    title: 'A folder cannot go inside itself',
    useServerMessage: true,
    action: 'fix-input',
  },
};

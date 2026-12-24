import { AppError } from './errors';

export const MAX_TEXT_BYTES = 2 * 1024 * 1024;

/** Decodes a file for editing. Refuses anything that would not survive being saved again. */
export function decodeText(data: Uint8Array): string {
  if (data.includes(0)) throw new AppError('invalid', 'This is not a text file, so it can’t be edited here.');
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
  } catch {
    throw new AppError('invalid', 'This file is not UTF-8 text. Editing it here would damage it.');
  }
}

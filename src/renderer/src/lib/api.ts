import type { Channel, Input, Output } from '@shared/contract';
import type { ErrorCode } from '@shared/types';

export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string
  ) {
    super(message);
  }
}

type Args<C extends Channel> = undefined extends Input<C> ? [input?: Input<C>] : [input: Input<C>];

/** Asks the main process to do something. Failures arrive as ApiError with a message fit to show. */
export async function api<C extends Channel>(channel: C, ...args: Args<C>): Promise<Output<C>> {
  const reply = await window.pipulse.call(channel, args[0]);
  if (!reply.ok) throw new ApiError(reply.code, reply.message);
  return reply.data as Output<C>;
}

export const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

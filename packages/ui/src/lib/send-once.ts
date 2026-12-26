/**
 * Calls whose connection went before the answer came. Whether the server did them is unknown, so sending a message again
 * could put it there twice: it goes with an id of its own, and a server that knows it takes the message once.
 */
import { CONNECTION_LOST } from '@atelier/protocol';
import { newId } from './new-id.ts';
import { errorCode, rpc } from './rpc.ts';

export const connectionLost = (error: unknown): boolean => errorCode(error) === CONNECTION_LOST;

/** For the person when a message may or may not have arrived. */
export const MAYBE_SENT = 'The connection was lost while sending. Check whether your message arrived before you send it again.';

/**
 * Sends a message, and again (with the same id) once the connection is back if it was lost on the way. An older server
 * would take it twice: there it fails with the lost connection. `again` false: never sent again by itself.
 */
export async function sendOnce<T>(send: (clientMutationId: string) => Promise<T>, again = true): Promise<T> {
  const id = newId();
  for (;;) {
    try {
      return await send(id);
    } catch (error) {
      if (!again || !connectionLost(error) || !(await takesOnce())) throw error;
    }
  }
}

/** Asked only after a lost connection: the call waits until it is back. */
async function takesOnce(): Promise<boolean> {
  for (;;) {
    try {
      return (await rpc().call('app.info', {})).sendsOnce === true;
    } catch (error) {
      if (!connectionLost(error)) return false;
    }
  }
}

/** A call that may be done twice without harm: asked once more when the connection was lost under it. */
export function askAgain<T>(call: () => Promise<T>): Promise<T> {
  return call().catch((error: unknown) => {
    if (connectionLost(error)) return call();
    throw error;
  });
}

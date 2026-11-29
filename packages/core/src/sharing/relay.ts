/** The co-op relay's encrypted channel (coop/channel.ts) as the two sides of a shared provider use it. */
import { joinRoom, openHostRoom, type StaticKey } from '../coop/channel.ts';
import type { RoomPort } from './host.ts';
import type { JoinPort } from './recipient.ts';

export async function openShareRoom(opts: { relayUrl: string; roomId: string; hostToken: string; psks: Uint8Array[]; staticKey: StaticKey; knownPeers: string[] }): Promise<RoomPort> {
  const room = await openHostRoom({ relayUrl: opts.relayUrl, roomId: opts.roomId, hostToken: opts.hostToken, psks: opts.psks, staticKey: opts.staticKey, knownPeers: opts.knownPeers });
  return {
    onPeer: (listener) =>
      void room.on('peer', (peer) =>
        listener({
          remoteKey: peer.remoteKey,
          pskIndex: peer.pskIndex,
          hello: { name: peer.hello.name },
          send: (m) => peer.send(m),
          onMessage: (l) => peer.onMessage(l),
          onClose: (l) => peer.onClose(() => l()),
          close: () => peer.close(),
        }),
      ),
    setPsks: (psks) => room.setPsks(psks),
    close: () => room.close(),
  };
}

export const joinShare: JoinPort = async (opts) => {
  const channel = await joinRoom({ relayUrl: opts.relayUrl, roomId: opts.roomId, psk: opts.psk, staticKey: opts.staticKey, hello: { name: opts.name, version: opts.version }, ...(opts.hostKey ? { hostKey: opts.hostKey } : {}), ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}) });
  return {
    get remoteKey() {
      return channel.remoteKey;
    },
    send: (m) => channel.send(m),
    onMessage: (l) => channel.onMessage(l),
    onClose: (l) => channel.onClose((reason) => l(String(reason))),
    close: () => channel.close(),
  };
};

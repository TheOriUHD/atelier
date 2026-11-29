/**
 * Sharing a provider with another Atelier (docs/ARCHITECTURE.md › Shared providers). The sharer's Atelier keeps the
 * provider and its credentials; the recipient's Atelier sends it model requests over the co-op relay's end-to-end
 * encrypted channel (coop/channel.ts) and gets the reply's events back. No key, token or sign-in ever crosses.
 *
 * The share code: `atelier-share:v1.<roomId>.<secret>`. The relay never sees the secret (both ends derive the Noise
 * pre-shared key from it). It works once and for five minutes: the first recipient to complete the handshake with it
 * gets a key of its own (`memberSecret`) and its device key is pinned; the code's key is dropped at once.
 *
 * Messages on the channel, JSON, after the handshake:
 *
 *   recipient → sharer   { t: 'models', id }                     the models this share offers, now
 *                        { t: 'chat', id, request, blobs }       a model request; `blobs` holds every image and file
 *                                                                its messages refer to, base64, by sha256
 *                        { t: 'cancel', id }
 *   sharer → recipient   { t: 'welcome', memberSecret, share }  once, right after the code was redeemed
 *                        { t: 'models', id, models, share }
 *                        { t: 'event', id, event }              a StreamEvent of the reply
 *                        { t: 'status', share }                 the limits and what is used, after each reply
 *                        { t: 'ended', reason }                 the share was revoked, ran out or expired
 */
import { createHash } from 'node:crypto';
import type { Message, Part } from '@atelier/protocol';
import { fromBase64Url, isRoomId } from '../coop/relay-protocol.ts';
import { INVITE_SECRET_PATTERN } from '../coop/invite.ts';
import type { ChatRequest, ListedModel, StreamEvent } from '../providers/types.ts';

export const SHARE_CODE_PREFIX = 'atelier-share:';
export const SHARE_CODE_VERSION = 'v1';
/** How long a share code can be redeemed. */
export const SHARE_CODE_TTL_MS = 5 * 60_000;
/** Requests of one recipient that run at once. */
export const SHARE_PARALLEL = 4;
/** Requests one recipient may start in a minute. */
export const SHARE_REQUESTS_PER_MINUTE = 60;

export interface ShareCode {
  roomId: string;
  secret: string;
  code: string;
}

export function makeShareCode(roomId: string, secret: string): ShareCode {
  if (!isRoomId(roomId) || !isSecret(secret)) throw new TypeError("That isn't a share code's room or secret.");
  return { roomId, secret, code: `${SHARE_CODE_PREFIX}${SHARE_CODE_VERSION}.${roomId}.${secret}` };
}

/** A share code as people paste it (spaces and line breaks around or inside it are fine); null for anything else. */
export function parseShareCode(text: string): ShareCode | null {
  const value = text.replace(/\s+/g, '');
  if (!value.startsWith(SHARE_CODE_PREFIX)) return null;
  const [version, roomId, secret, ...rest] = value.slice(SHARE_CODE_PREFIX.length).split('.');
  if (version !== SHARE_CODE_VERSION || rest.length || !roomId || !secret || !isRoomId(roomId) || !isSecret(secret)) return null;
  return { roomId, secret, code: value };
}

const isSecret = (secret: string) => INVITE_SECRET_PATTERN.test(secret) && fromBase64Url(secret)?.length === 32;

/** What a share allows and what was used, as both sides show it. */
export interface ShareTerms {
  /** The sharer's name, and the provider's as they called it. */
  sharer: string;
  provider: string;
  /** Access ends then (ms since epoch); null: until revoked. */
  endsAt: number | null;
  maxTokens: number | null;
  maxCostUsd: number | null;
  /** A plan: requests stop once its allowance is this many percent used. */
  maxPlanPercent?: number | null;
  usedTokens: number;
  usedCostUsd: number;
}

/** A model as the share offers it: what the recipient's Atelier needs to list it. */
export type SharedModel = Pick<ListedModel, 'modelId' | 'displayName' | 'contextLength' | 'maxOutput' | 'capabilities' | 'tier' | 'effortLevels' | 'recommendedEffort'>;

export type RequestOverWire = Omit<ChatRequest, 'signal' | 'queue'>;

export type ToSharer =
  | { t: 'models'; id: string }
  | { t: 'chat'; id: string; request: RequestOverWire; blobs: Record<string, string> }
  | { t: 'cancel'; id: string };

export type ToRecipient =
  | { t: 'welcome'; memberSecret: string; share: ShareTerms; models: SharedModel[] }
  | { t: 'models'; id: string; models: SharedModel[]; share: ShareTerms }
  | { t: 'event'; id: string; event: StreamEvent }
  | { t: 'status'; share: ShareTerms }
  | { t: 'ended'; reason: string };

/** The sha256 of every image and file the messages refer to (tool results included). */
export function blobsOf(messages: readonly Message[]): Set<string> {
  const out = new Set<string>();
  const walk = (parts: readonly Part[]) => {
    for (const p of parts) {
      if (p.type === 'image' || p.type === 'document') out.add(p.blob);
      else if (p.type === 'tool_result') walk(p.content);
    }
  };
  for (const m of messages) walk(m.parts);
  return out;
}

export const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** The wire's blobs, checked: each must be what its name says. Null when one isn't. */
export function readBlobs(blobs: Record<string, string>): Map<string, Uint8Array> | null {
  const out = new Map<string, Uint8Array>();
  for (const [sha, data] of Object.entries(blobs)) {
    if (!/^[0-9a-f]{64}$/.test(sha) || typeof data !== 'string') return null;
    const bytes = new Uint8Array(Buffer.from(data, 'base64'));
    if (sha256(bytes) !== sha) return null;
    out.set(sha, bytes);
  }
  return out;
}

# Push relay

`push.atelierhq.dev` hands notifications to Apple for the iPhone and iPad app. Apple takes them only from the maker of
an app, signed with the maker's key, and Atelier runs on people's own servers: those send here, and the relay sends on.

- `src/index.js`: the Worker. `POST /v1/push` takes one message for one phone; `GET /` answers `Atelier push relay`.
- The server's side is `packages/core/src/personal/phone-push.ts` and `live-progress.ts`; the app's is
  `apps/ios/Sources/Push.swift` and `apps/ios/NotificationService`.

## What it can see

- **Alerts are sealed.** A phone makes its own key when it registers with its server. The title and the text are encrypted
  with it (AES-256-GCM), and only the phone opens them. The relay and Apple see the phone's address, the number on the
  app's icon, an id that keeps one chat's notifications together, and which of four kinds it is: `permission`,
  `question`, `finished` or `reminder`. The kind picks the fixed words shown if the phone can't open the sealed ones.
- **Progress on the lock screen** says openly whether it works, waits, is done or failed, how many steps of how many are
  done, and one of a few fixed words such as `run` or `web`. What it does in words is sealed like an alert. The chat's name is put there by
  the app and never leaves the phone.
- Nothing is stored and nothing is logged (observability is off in `wrangler.toml`).

## Limits

40 messages a minute for one phone, 300 for one address, 6 KB each. A phone Apple doesn't know any more answers 410, and
the server forgets it.

## Deploy

1. In the Apple developer account, under Certificates, Identifiers & Profiles › Keys, make two keys with **Apple Push
   Notifications service (APNs)**, each limited to the topic `dev.atelierhq.mobile`: one for production (App Store and
   TestFlight) and one for sandbox (builds put on a phone by Xcode). Each `.p8` file can be downloaded once.
2. From this folder:

   ```sh
   npx wrangler deploy
   npx wrangler secret put APPLE_TEAM_ID
   npx wrangler secret put APNS_KEY_ID
   npx wrangler secret put APNS_KEY < AuthKey_PRODUCTION.p8
   npx wrangler secret put APNS_KEY_ID_SANDBOX
   npx wrangler secret put APNS_KEY_SANDBOX < AuthKey_SANDBOX.p8
   ```

   One key for both services works too: leave out the two `_SANDBOX` secrets.

3. In the app, Settings › General › Send a test.

`node --test deploy/push/src` runs the tests. A server uses another relay with `ATELIER_PUSH_RELAY=https://…`, and none with
`ATELIER_PUSH_RELAY=` (empty).

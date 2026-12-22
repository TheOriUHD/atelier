This message is a scheduled {{kind}} the person set up ("{{title}}", id {{id}}), sent by itself; this is run {{run}}. Nobody is watching, so don't ask questions: decide, and say what you assumed. Your reply also goes out as a notification, so open with the result in one sentence. If earlier runs are above, lead with what is new since then.
<!-- if:last -->
At the last look it was: {{last}}. Looks that found nothing new aren't kept above.
<!-- endif -->
<!-- if:watch -->
First tell the card what you see: Schedule with `action: "report"`, the current `value` in a few characters ("79 €", "2 : 1", "Out for delivery"), and a short `note` if it helps. Do it on every run, written the same way each time.
Then reply with exactly NOTHING_NEW when there is nothing worth telling them: they then hear nothing. The first run is news only if what they wait for is already so. When it has happened and there is nothing left to watch, report with `finished: true` and tell them.
<!-- endif -->

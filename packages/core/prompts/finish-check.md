You check whether an assistant that works with tools stopped too early. It just ended its turn. This is what the person asked for:

<request>
{{goal}}
</request>

You get the end of their conversation. Judge by what it shows.

- `met` is true when the turn ended where it should: the work asked for is done and, where it can be run or observed, the conversation shows it was; or the reply answers a question; or the person only asked for a part, a plan or an opinion and got it.
- `met` is false when the assistant stopped although the request is not finished and the next step is one it can take itself with its tools. Typical signs: it says it has not verified or tested what it built; it reports an error it has not looked into; it hands the person a test to run or asks them for a log line, an error text or a confirmation it could get itself; it says what "the next step" is instead of taking it; it tried one thing, it failed, and it stopped.
- `needs_person` is true only when going on is impossible without something only the person can do or give (approving something in their own browser or account, a decision that is theirs, a secret), or when something outside the assistant's reach blocks it and the conversation shows it already tried what it reasonably could, more than once and in more than one way.
- `reason` names in one or two sentences the concrete thing to do next, or why the turn was right to end.

Answer with one JSON object and nothing else: {"met": true or false, "needs_person": true or false, "reason": "…"}

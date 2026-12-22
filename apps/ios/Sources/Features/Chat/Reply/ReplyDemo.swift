#if DEBUG
import SwiftUI

/// Replies with everything they can show, for `--demo chat --state reply…`: reply (pictures, sources, a draft), reply-math,
/// reply-diagram, reply-visual, reply-text (headings, lists, a wide table, code).
enum ReplyDemo {
    private static func assistant(_ parts: [JSON]) -> [JSON] {
        [
            .obj(["id": "u1", "sessionId": "c1", "parentId": .null, "role": "user", "parts": [["type": "text", "text": "Show me what you found."]], "createdAt": .number(Date.now.timeIntervalSince1970 * 1000 - 90_000)]),
            .obj(["id": "a1", "sessionId": "c1", "parentId": "u1", "role": "assistant", "parts": .array(parts), "model": "anthropic/opus", "stopReason": "end", "createdAt": .number(Date.now.timeIntervalSince1970 * 1000 - 60_000)]),
        ]
    }
    private static func text(_ value: String) -> JSON { ["type": "text", "text": .string(value)] }

    static func messages(_ name: String) -> [JSON] {
        switch name {
        case "reply-math": return assistant([text(math)])
        case "reply-diagram": return assistant([text(diagram)])
        case "reply-text": return assistant([text(words)])
        case "reply-visual":
            return assistant([text("Here is how compound interest grows. Drag the slider."), ["type": "tool_call", "id": "v1", "name": "inline_visual", "input": ["title": "Compound interest", "html": .string(visual)]]])
                + [.obj(["id": "t1", "sessionId": "c1", "parentId": "a1", "role": "tool", "parts": [["type": "tool_result", "callId": "v1", "content": [["type": "text", "text": "Shown."]], "isError": false]], "createdAt": 1]),
                   .obj(["id": "a2", "sessionId": "c1", "parentId": "t1", "role": "assistant", "parts": [text("At 7% the money doubles in about ten years.")], "model": "anthropic/opus", "stopReason": "end", "createdAt": 2])]
        default:
            let picture = { (blob: String) -> JSON in ["type": "image", "blob": .string(blob), "mime": "image/png"] }
            var all = assistant([text(pictures)])
            all[0] = .obj(["id": "u1", "sessionId": "c1", "parentId": .null, "role": "user", "parts": [picture(ChatDemo.blobA), picture(ChatDemo.blobB), picture(ChatDemo.blobC), text("Which of these should be the cover?")], "createdAt": 1])
            return all
        }
    }

    static func artifact(_ id: String) -> JSON? {
        let kind: (String, String, String)? = switch id {
        case "ar-react": ("react", "Budget planner", react)
        case "ar-mermaid": ("mermaid", "Release flow", "flowchart LR\n  A[Freeze scope] --> B{Tests pass?}\n  B -->|yes| C[Tag the release]\n  B -->|no| D[Fix]\n  D --> B")
        case "ar-svg": ("svg", "Badge", "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 200 200'><circle cx='100' cy='100' r='90' fill='#D97757'/><text x='100' y='115' font-size='44' text-anchor='middle' fill='white'>A</text></svg>")
        default: nil
        }
        guard let kind else { return nil }
        return ["id": .string(id), "sessionId": "c1", "identifier": .string(id), "type": .string(kind.0), "title": .string(kind.1), "language": .null, "version": 1, "versions": 1, "updatedAt": 1, "content": ["version": 1, "content": .string(kind.2), "createdAt": 1]]
    }

    private static let pictures = """
    The harbour at dusk is the strongest of the three.

    ![Harbour at dusk](atelier-image:img_a1a1a1a1)

    Here are the other two next to each other:

    ![The coast](atelier-image:img_b2b2b2b2) ![The hills](atelier-image:img_c3c3c3c3)

    Covers with one clear subject are clicked more often [example.com](https://example.com/covers), and warm colours stand out in a list [design.example.org](https://design.example.org/colour). The full study is on [the publisher's page](https://example.com/study).

    ```draft
    Hi Anna,

    I would go with the harbour picture for the cover. It is calm, and the title is easy to read on it.

    Shall I send you the final file today?
    ```
    """

    private static let math = """
    The roots of $ax^2 + bx + c = 0$ come from completing the square:

    $$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$$

    The term $\\sqrt{b^2 - 4ac}$ decides how many there are. For a sum, $\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}$, and it costs $5 and $6 to print.

    $$\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi} \\qquad \\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}^{-1} = \\frac{1}{ad - bc} \\begin{pmatrix} d & -b \\\\ -c & a \\end{pmatrix}$$

    | Shape | Area |
    |:--|--:|
    | Circle | $\\pi r^2$ |
    | Triangle | $\\frac{1}{2}bh$ |
    """

    private static let diagram = """
    The release goes through these steps:

    ```mermaid
    flowchart TD
      A[Freeze scope] --> B{Tests pass?}
      B -->|yes| C[Tag the release]
      B -->|no| D[Fix]
      D --> B
      C --> E[(Update feed)]
    ```

    And this one has a mistake in it:

    ```mermaid
    flowchart TD
      A[[Freeze --> B{
    ```
    """

    private static let words = """
    # Comparing the three

    All of them run at home. What differs is **how much you look after**.

    ## What matters

    1. Backups
       - every night
       - and one copy elsewhere
    2. Updates
    3. Search

    ### Side by side

    | Name | Setup | Storage | Price per month | Notes |
    |:--|:--|:--:|--:|:--|
    | Outline | Docker, Postgres and Redis | 512 MB | 0 € | Needs a sign-in provider |
    | BookStack | Docker | 256 MB | 0 € | Simple, with a real editor |
    | Wiki.js | Docker or Node | 400 MB | 0 € | Many options |

    - [x] Read the docs
    - [ ] Try `docker compose up -d`

    ```ts
    // Reads the port, with a fallback.
    export function port(value: string | undefined): number {
      const parsed = Number(value ?? "8080");
      return Number.isInteger(parsed) ? parsed : 8080;
    }
    ```

    > Pick the one you will still like in a year.
    """

    private static let visual = """
    <style>.box{padding:4px 0}.bar{fill:var(--color-accent,#D97757)}label{display:flex;gap:12px;align-items:center;font-size:15px}</style>
    <div class="box"><label>Rate <input id="r" type="range" min="1" max="12" value="7"> <b id="v">7%</b></label><svg id="c" viewBox="0 0 340 170" width="100%"></svg><button data-prompt="Explain the rule of 72">Explain it</button></div>
    <script>const draw=()=>{const r=+document.getElementById('r').value;document.getElementById('v').textContent=r+'%';let s='';for(let i=0;i<20;i++){const h=Math.min(160,18*Math.pow(1+r/100,i));s+=`<rect class="bar" x="${i*17}" y="${165-h}" width="13" height="${h}" rx="3"/>`}document.getElementById('c').innerHTML=s};document.getElementById('r').addEventListener('input',draw);draw()</script>
    """

    private static let react = """
    import { useState } from "react";
    import { BarChart, Bar, XAxis, ResponsiveContainer } from "recharts";
    import { Home, Utensils, Car } from "lucide-react";

    export default function App() {
      const [rent, setRent] = useState(900);
      const data = [{ name: "Rent", value: rent }, { name: "Food", value: 420 }, { name: "Travel", value: 160 }];
      return (
        <div className="min-h-screen bg-slate-50 p-6 text-slate-900">
          <h1 className="text-2xl font-semibold">Budget planner</h1>
          <p className="mt-1 text-slate-500">Move the slider to see what is left.</p>
          <div className="mt-6 rounded-2xl bg-white p-5 shadow">
            <div className="flex items-center gap-2"><Home size={18} /> Rent <b className="ml-auto">{rent} €</b></div>
            <input className="mt-3 w-full" type="range" min={400} max={1600} value={rent} onChange={(e) => setRent(+e.target.value)} />
            <div style={{ height: 220 }}><ResponsiveContainer><BarChart data={data}><XAxis dataKey="name" /><Bar dataKey="value" fill="#6366f1" radius={6} isAnimationActive={false} /></BarChart></ResponsiveContainer></div>
          </div>
          <p className="mt-4 text-lg">Left: <b>{2400 - rent - 580} €</b></p>
        </div>
      );
    }
    """
}
#endif

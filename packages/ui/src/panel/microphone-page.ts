// The extension's microphone page (microphone.html): the side panel can't ask for the microphone itself, so it opens this
// tab, which does; the browser then lets the whole extension, the panel included, use it. See microphone.ts.
import '../styles.css';

const status = document.getElementById('status')!;
const again = document.getElementById('again') as HTMLButtonElement;

async function ask(): Promise<void> {
  again.hidden = true;
  status.textContent = 'Allow the microphone in the question your browser shows.';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => track.stop());
    status.textContent = 'The microphone is allowed. Dictate in Atelier’s side panel: this tab closes by itself.';
    setTimeout(() => window.close(), 2500);
  } catch (error) {
    const name = error instanceof DOMException ? error.name : '';
    status.textContent =
      name === 'NotFoundError'
        ? 'This computer has no microphone Atelier can use.'
        : 'The microphone wasn’t allowed. Ask again, or allow it for Atelier in your browser’s settings for this extension.';
    again.hidden = false;
  }
}

again.addEventListener('click', () => void ask());
void ask();

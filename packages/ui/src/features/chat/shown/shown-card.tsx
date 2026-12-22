/** A card the `Show` tool made (protocol/src/shown.ts), where it stands in the reply. */
import { memo } from 'react';
import type { ToolCallPart, ToolResultPart } from '@atelier/protocol';
import { Listen } from './listen.tsx';
import { Markup } from './markup.tsx';
import { Pictures } from './pictures.tsx';
import { Places } from './places.tsx';
import { Products } from './products.tsx';
import { Quiz } from './quiz.tsx';
import { Recipe } from './recipe.tsx';
import { Sounds } from './sounds.tsx';
import { StepTimer } from './timer.tsx';
import { Trip } from './trip.tsx';
import { Videos } from './video.tsx';
import { Weather } from './weather.tsx';

/** Room for each kind while it is looked up, close to what it will take, so the text below moves little. */
const HEIGHT: Record<string, string> = { pictures: 'h-52', products: 'h-72', places: 'h-80', weather: 'h-44', quiz: 'h-64', sounds: 'h-32', timer: 'h-56', markup: 'h-80', recipe: 'h-96', trip: 'h-112', video: 'h-32', listen: 'h-52' };

export const ShownCard = memo(function ShownCard({ call, result, running }: { call: ToolCallPart; result: ToolResultPart | undefined; running: boolean }) {
  if (!result) {
    if (!running) return null;
    const kind = String((call.input as { kind?: unknown } | null)?.kind ?? '');
    return <div role="status" aria-label="Making a card" className={`w-full animate-pulse rounded-2xl bg-skeleton/50 motion-reduce:animate-none ${HEIGHT[kind] ?? 'h-40'}`} />;
  }
  const shown = result.shown;
  switch (shown?.kind) {
    case 'pictures':
      return <Pictures shown={shown} />;
    case 'products':
      return <Products shown={shown} />;
    case 'sounds':
      return <Sounds shown={shown} />;
    case 'quiz':
      return <Quiz shown={shown} id={call.id} />;
    case 'places':
      return <Places shown={shown} />;
    case 'weather':
      return <Weather shown={shown} />;
    case 'timer':
      return <StepTimer shown={shown} id={call.id} />;
    case 'markup':
      return <Markup shown={shown} />;
    case 'recipe':
      return <Recipe shown={shown} id={call.id} />;
    case 'trip':
      return <Trip shown={shown} id={call.id} />;
    case 'video':
      return <Videos shown={shown} />;
    case 'listen':
      return <Listen shown={shown} id={call.id} />;
    default:
      return null;
  }
});

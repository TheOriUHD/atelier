/**
 * The right-click menu of an image (Copy image, Save image…), wherever one is shown: in a message, in the lightbox. What
 * it offers comes from the app (`ImageMenuContext`), since copying and saving a stored file need the platform; where
 * nothing provides it, the right-click is left to the browser.
 */
import { createContext, useContext, useMemo, useState, type KeyboardEvent, type MouseEvent } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Menu, MenuContent, MenuItem } from './menu.tsx';

export interface MenuImage {
  src: string;
  alt?: string | undefined;
}

export interface ImageMenuItem {
  label: string;
  icon: LucideIcon;
  run(): void;
}

export const ImageMenuContext = createContext<((image: MenuImage) => ImageMenuItem[]) | null>(null);

/** Handlers for an image (or the button around it) and the menu to render beside it. */
export function useImageMenu() {
  const itemsFor = useContext(ImageMenuContext);
  const [open, setOpen] = useState<{ x: number; y: number; items: ImageMenuItem[] } | null>(null);
  const anchor = useMemo(
    () =>
      open
        ? { getBoundingClientRect: () => DOMRect.fromRect({ x: open.x, y: open.y, width: 0, height: 0 }) }
        : undefined,
    [open],
  );
  const show = (image: MenuImage, x: number, y: number) => {
    const items = itemsFor?.(image) ?? [];
    if (items.length === 0) return false;
    setOpen({ x, y, items });
    return true;
  };
  return {
    onContextMenu(image: MenuImage, e: MouseEvent<HTMLElement>) {
      // Right-clicks in the open menu reach here through the React tree, though it is portalled elsewhere.
      if (!e.currentTarget.contains(e.target as Node)) return;
      const box = e.currentTarget.getBoundingClientRect();
      // The keyboard's menu key has no pointer: the menu opens under the image.
      const at = e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: box.left + 8, y: box.bottom };
      if (show(image, at.x, at.y)) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    onKeyDown(image: MenuImage, e: KeyboardEvent<HTMLElement>) {
      if (!(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) return;
      const box = e.currentTarget.getBoundingClientRect();
      if (show(image, box.left + 8, box.bottom)) e.preventDefault();
    },
    menu: open && (
      <Menu open onOpenChange={(next) => !next && setOpen(null)}>
        <MenuContent anchor={anchor} className="w-52">
          {open.items.map((item) => (
            <MenuItem key={item.label} icon={item.icon} onClick={item.run}>
              {item.label}
            </MenuItem>
          ))}
        </MenuContent>
      </Menu>
    ),
  };
}

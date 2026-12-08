/** What the right-click menu of an image offers in this app (components/ui/image-menu.tsx). */
import { Copy, Download } from 'lucide-react';
import { toast, type ImageMenuItem, type MenuImage } from '../../components/ui/index.ts';
import { canCopyImages, copyImage, saveImage } from '../../lib/image-files.ts';
import { desktop } from '../../lib/platform.ts';

export function imageMenuItems(image: MenuImage): ImageMenuItem[] {
  return [
    ...(canCopyImages()
      ? [{ label: 'Copy image', icon: Copy, run: () => void copyImage(image.src).then(() => toast.success('Image copied'), () => toast.error('The image could not be copied.')) }]
      : []),
    {
      label: desktop ? 'Save image…' : 'Download image',
      icon: Download,
      run: () => void saveImage(image.src).catch(() => toast.error('The image could not be saved.')),
    },
  ];
}

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Products } from './shown/products.tsx';

const item = (name: string, facts: Record<string, string>) => ({ name, shop: 'Geizhals / MediaMarkt / Saturn', url: 'https://example.com/x', facts: Object.entries(facts).map(([label, value]) => ({ label, value })) });

describe('the product card', () => {
  it('keeps every column inside its share of the card, however long a shop is called', () => {
    render(<Products shown={{ kind: 'products', items: [item('A', { Battery: '5000 mAh' }), item('B', { Battery: '6000 mAh' })] }} />);
    // Without it a line that doesn't wrap makes the column wider than its place and it lies over the next one.
    for (const li of screen.getAllByRole('listitem')) expect(li.style.gridTemplateColumns).toBe('minmax(0, 1fr)');
  });

  it('gives a row to what two products have, and keeps what only one has in its own column', () => {
    render(<Products shown={{ kind: 'products', items: [item('A', { Battery: '5000 mAh', Chip: 'Fast' }), item('B', { Battery: '6000 mAh' }), item('C', {})] }} />);
    expect(screen.getAllByText('Battery')).toHaveLength(3);
    expect(screen.getAllByText('–')).toHaveLength(1);
    expect(screen.getAllByText('Chip:')).toHaveLength(1);
    expect(screen.getByText('Fast')).toBeTruthy();
  });

  it('lists every fact of a single product', () => {
    render(<Products shown={{ kind: 'products', items: [item('A', { Battery: '5000 mAh', Chip: 'Fast' })] }} />);
    expect(screen.getByText('Battery')).toBeTruthy();
    expect(screen.getByText('Chip')).toBeTruthy();
  });
});

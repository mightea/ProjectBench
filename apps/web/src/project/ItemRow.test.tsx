import type { ChecklistItem } from '@projectbench/core/schemas';
import { DndContext } from '@dnd-kit/core';
import { SortableContext } from '@dnd-kit/sortable';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ItemRow } from './ItemRow.tsx';

const ID = 'HI-dJMbmcS0';

const item = (overrides: Partial<ChecklistItem>): ChecklistItem => ({
  id: 'i1',
  checklistId: 'c1',
  text: 'Clean the AutoDos compartment',
  state: 'open',
  orderedAt: null,
  orderRef: null,
  paidTotal: null,
  paidCurrency: null,
  expectedDate: null,
  doneAt: null,
  dueDate: null,
  quantity: null,
  unit: null,
  note: null,
  links: [],
  ...overrides,
} as ChecklistItem);

function renderRow(row: ChecklistItem, kind: 'todo' | 'buy' = 'todo') {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ title: 'Reinigung der AutoDos-Einheit', author: 'Miele' }), { headers: { 'content-type': 'application/json' } })),
  );
  const onOpen = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <DndContext>
        <SortableContext items={[row.id]}>
          <ul>
            <ItemRow item={row} kind={kind} onToggle={() => {}} onOpen={onOpen} />
          </ul>
        </SortableContext>
      </DndContext>
    </QueryClientProvider>,
  );
  return onOpen;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ItemRow', () => {
  it('renders the note as Markdown with working links and a video card', async () => {
    const onOpen = renderRow(item({ note: `**No disassembly** needed.\nVideo: https://www.youtube.com/watch?v=${ID}` }));
    expect(screen.getByText('No disassembly').tagName).toBe('STRONG');

    fireEvent.click(screen.getByRole('link', { name: `https://www.youtube.com/watch?v=${ID}` }));
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('No disassembly'));
    expect(onOpen).toHaveBeenCalledOnce();

    const card = await screen.findByRole('link', { name: /Reinigung der AutoDos-Einheit/ });
    expect(card.getAttribute('href')).toBe(`https://www.youtube.com/watch?v=${ID}`);
    expect(card.querySelector('img')?.getAttribute('src')).toBe(`/api/youtube/${ID}/thumb`);
  });

  it('keeps the title as the only button that opens the item', () => {
    renderRow(item({ note: 'Plain note' }));
    expect(screen.getAllByRole('button').map((b) => b.textContent)).not.toContain('Plain note');
  });

  it('shows a YouTube shop link as a video card instead of a chip', async () => {
    renderRow(
      item({
        links: [
          { id: 'l1', url: `https://youtu.be/${ID}`, shop: 'youtu.be', price: null, currency: null, note: null, preferred: false },
          { id: 'l2', url: 'https://shop.example.com/disk', shop: 'Shop', price: 12, currency: 'CHF', note: null, preferred: true },
        ],
      }),
      'buy',
    );
    await waitFor(() => expect(screen.getByRole('link', { name: /Reinigung der AutoDos-Einheit/ })).toBeTruthy());
    expect(screen.queryByText('youtu.be')).toBeNull();
    expect(screen.getByText('Shop')).toBeTruthy();
  });
});

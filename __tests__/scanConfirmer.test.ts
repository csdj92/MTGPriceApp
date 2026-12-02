/** The live scanner reads ~2 frames a second; only agreeing reads may change the collection. */
import {describe, expect, it} from '@jest/globals';
import {ScanConfirmer} from '../src/services/scanConfirmer';

const card = (id: string) => ({Unique_ID: id});
const single = (id: string) => ({kind: 'single' as const, card: card(id)});
const multiple = (...ids: string[]) => ({kind: 'multiple' as const, cards: ids.map(card)});

describe('ScanConfirmer', () => {
  it('adds a card only after two reads agree on it', () => {
    const c = new ScanConfirmer();
    expect(c.observe(single('14-242'), 0)).toEqual({action: 'wait'});
    expect(c.observe(single('14-242'), 500)).toEqual({action: 'accept', card: card('14-242')});
  });

  it('never adds a card from one misread frame (Merlin #227 read once as #221 -> Toulouse)', () => {
    const c = new ScanConfirmer();
    const actions = [single('14-227'), single('14-221'), single('14-227'), null, single('14-227')].map((f, i) =>
      c.observe(f, i * 500),
    );
    const accepted = actions.filter(a => a.action === 'accept').map(a => (a as any).card.Unique_ID);
    expect(accepted).toEqual(['14-227']);
  });

  it('adds a card once while it stays in view, however its number is read', () => {
    const c = new ScanConfirmer();
    const accepted = Array.from({length: 12}, (_, i) => c.observe(single('14-236'), i * 500)).filter(
      a => a.action === 'accept',
    );
    expect(accepted).toHaveLength(1);
  });

  it('adds it again after the camera has seen no card for a moment, for a second copy', () => {
    const c = new ScanConfirmer();
    c.observe(single('14-236'), 0);
    expect(c.observe(single('14-236'), 500).action).toBe('accept');
    for (let t = 625; t <= 2500; t += 125) {
      c.frame(false, t); // card moved away: frames see no card
    }
    c.observe(single('14-236'), 3000);
    expect(c.observe(single('14-236'), 3500).action).toBe('accept');
  });

  it('does not add a held card again when reads pause (Mulan: reads 3.4 s apart, card still in view)', () => {
    const c = new ScanConfirmer();
    c.observe(single('14-234'), 0);
    expect(c.observe(single('14-234'), 475).action).toBe('accept');
    for (let t = 600; t <= 4000; t += 125) {
      c.frame(true, t);
    }
    expect(c.observe(single('14-234'), 3866).action).toBe('wait');
    expect(c.observe(single('14-234'), 4520).action).toBe('wait');
  });

  it('counts reads a few seconds apart as agreeing (Pepita: 3.05 s apart)', () => {
    const c = new ScanConfirmer();
    c.observe(single('14-233'), 0);
    expect(c.observe(single('14-233'), 3050).action).toBe('accept');
  });

  it('opens the picker only when the same short list is read twice', () => {
    const c = new ScanConfirmer();
    expect(c.observe(multiple('P1-14', 'ROF-176'), 0)).toEqual({action: 'wait'});
    expect(c.observe(multiple('ROF-176', 'P1-14'), 500)).toEqual({action: 'pick', cards: [card('ROF-176'), card('P1-14')]});
  });

  it('ignores long lists from garbage reads ("SS" -> dozens of cards)', () => {
    const c = new ScanConfirmer();
    const many = Array.from({length: 40}, (_, i) => `TFC-${i}`);
    expect(c.observe(multiple(...many), 0)).toEqual({action: 'wait'});
    expect(c.observe(multiple(...many), 500)).toEqual({action: 'wait'});
  });

  it('a list that contains the confirmed card does not reopen the picker', () => {
    const c = new ScanConfirmer();
    c.observe(single('14-227'), 0);
    c.observe(single('14-227'), 500);
    c.observe(multiple('14-52', '14-227'), 1000);
    expect(c.observe(multiple('14-52', '14-227'), 1500)).toEqual({action: 'wait'});
  });
});

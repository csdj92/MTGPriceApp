/** The scan screen's list edits reach the collection; clearing the list does not. */
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {beforeEach, describe, expect, it, jest} from '@jest/globals';

const mockApply = jest.fn(async (_change: unknown) => {});
jest.mock('../src/services/scanCollectionSync', () => ({
  ...(jest.requireActual('../src/services/scanCollectionSync') as object),
  applyCopyChange: (change: unknown) => mockApply(change),
}));
jest.mock('../src/services/LorcanaService', () => ({}));
jest.mock('../src/services/DatabaseAccess', () => ({}));

const {useScanCollectionSync} = require('../src/hooks/useScanCollectionSync');

type Entry = {id: string; normalCount: number; foilCount: number};
let api: {track: (id: string, col: string, foil: boolean) => void; forget: () => void};
const onRemoved = jest.fn();
const Probe = ({scanned}: {scanned: Entry[]}) => {
  api = useScanCollectionSync(scanned, onRemoved);
  return null;
};
const flush = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });

let renderer: TestRenderer.ReactTestRenderer;
const show = async (scanned: Entry[]) => {
  await act(async () => {
    if (renderer) renderer.update(<Probe scanned={scanned} />);
    else renderer = TestRenderer.create(<Probe scanned={scanned} />);
  });
  await flush();
};

beforeEach(async () => {
  mockApply.mockClear();
  onRemoved.mockClear();
  renderer = undefined as any;
  await show([]);
});

describe('useScanCollectionSync', () => {
  it('removing a scanned card from the list takes its copies out of the collection', async () => {
    api.track('14-221', 'set-14', false);
    await show([{id: '14-221', normalCount: 1, foilCount: 0}]);
    expect(mockApply).not.toHaveBeenCalled(); // the add itself is not repeated

    await show([]);
    expect(mockApply).toHaveBeenCalledWith({cardId: '14-221', collectionId: 'set-14', normal: -1, foil: 0});
    expect(onRemoved).toHaveBeenCalledWith(1);
  });

  it('applies the foil toggle once, not on every later render', async () => {
    api.track('14-236', 'set-14', false);
    await show([{id: '14-236', normalCount: 1, foilCount: 0}]);
    await show([{id: '14-236', normalCount: 0, foilCount: 1}]);
    await show([{id: '14-236', normalCount: 0, foilCount: 1}]);
    expect(mockApply.mock.calls).toEqual([[{cardId: '14-236', collectionId: 'set-14', normal: -1, foil: 1}]]);
    expect(onRemoved).not.toHaveBeenCalled();
  });

  it('clearing the list leaves the collection alone', async () => {
    api.track('14-234', 'set-14', false);
    await show([{id: '14-234', normalCount: 1, foilCount: 0}]);
    api.forget();
    await show([]);
    expect(mockApply).not.toHaveBeenCalled();
  });

  it('leaves cards from typed searches alone', async () => {
    await show([{id: 'TFC-1', normalCount: 1, foilCount: 0}]);
    await show([]);
    expect(mockApply).not.toHaveBeenCalled();
  });
});

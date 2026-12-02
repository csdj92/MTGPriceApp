/**
 * Top Cards shows stored prices and reloads when the daily refresh finishes,
 * instead of requesting each of its cards from Lorcast whenever it opens.
 */
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {beforeEach, describe, expect, it, jest} from '@jest/globals';

const mockGetCardPrice = jest.fn<(...args: unknown[]) => Promise<unknown>>();
let mockRefreshListener: (() => void) | null = null;
jest.mock('../src/services/PriceService', () => ({
  priceService: {
    getCardPrice: (...a: unknown[]) => mockGetCardPrice(...a),
    onPricesRefreshed: (listener: () => void) => {
      mockRefreshListener = listener;
      return () => {
        mockRefreshListener = null;
      };
    },
  },
}));

const card = (id: string, usd: string) => ({Unique_ID: id, Name: id, Set_Num: 5, Card_Num: 1, Rarity: 'Rare', prices: {usd, usd_foil: null}});
const mockGetTop = jest.fn<(...args: unknown[]) => Promise<unknown[]>>();
const mockGetHistory = jest.fn<(...args: unknown[]) => Promise<unknown[]>>();
jest.mock('../src/services/LorcanaService', () => ({
  getTopExpensiveOwnedCards: (...a: unknown[]) => mockGetTop(...a),
  getLorcanaCollectionValueHistory: (...a: unknown[]) => mockGetHistory(...a),
  getLorcanaCardWithPrice: async () => null,
}));

// Run the focus effect like a mount effect.
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (effect: () => void | (() => void)) => require('react').useEffect(effect, [effect]),
}));
jest.mock('../src/context/ThemeContext', () => ({
  useTheme: () => ({theme: new Proxy({}, {get: () => '#000'}), isDark: false}),
}));
jest.mock('@d11/react-native-fast-image', () => Object.assign(() => null, {resizeMode: {cover: 'cover', contain: 'contain'}}));
jest.mock('../src/components/lorcana/PortfolioValueChart', () => 'PortfolioValueChart');
jest.mock('../src/components/lorcana/LorcanaCardModal', () => 'LorcanaCardModal');
jest.mock('../src/utils/imageUtils', () => ({getImageSource: () => ({uri: 'x'})}));

const TopCardsScreen = require('../src/screens/collection/TopCardsScreen').default;

const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
    });
  }
};
const shownTexts = (r: TestRenderer.ReactTestRenderer) =>
  r.root.findAll(n => (n.type as unknown) === 'Text').map(n => [n.props.children].flat().join(''));

beforeEach(() => {
  mockGetCardPrice.mockReset();
  mockGetTop.mockReset();
  mockGetHistory.mockReset();
  mockGetHistory.mockResolvedValue([]);
  mockRefreshListener = null;
});

describe('TopCardsScreen prices', () => {
  it('shows stored prices without asking Lorcast for each card', async () => {
    mockGetTop.mockResolvedValue([card('SSK-1', '10.00'), card('SSK-2', '5.00')]);
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(<TopCardsScreen />);
    });
    await settle();

    expect(mockGetCardPrice).not.toHaveBeenCalled();
    expect(shownTexts(r).some(t => t.includes('10.00'))).toBe(true);
  });

  it('reloads when the daily price refresh finishes', async () => {
    mockGetTop.mockResolvedValue([card('SSK-1', '10.00')]);
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(<TopCardsScreen />);
    });
    await settle();

    mockGetTop.mockResolvedValue([card('SSK-1', '42.00')]);
    expect(mockRefreshListener).not.toBeNull();
    await act(async () => {
      mockRefreshListener!();
    });
    await settle();

    expect(shownTexts(r).some(t => t.includes('42.00'))).toBe(true);
    expect(mockGetCardPrice).not.toHaveBeenCalled();
  });
});

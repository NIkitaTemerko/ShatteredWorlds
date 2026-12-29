import { describe, expect, it, vi } from 'vitest';
import {
  planCharacterRoll,
  resolveRollMode,
} from '../src/shared/helpers/Character/buildCharacterRollExpression';
import { characterRoll } from '../src/shared/helpers/Character/characterRoll';
import { localize, t } from '../src/shared/i18n';
import { STAT_NAME_KEYS } from '../src/shared/model/constants/characterDefaults';

const advantage = { target: 'check', stat: 'force', mode: 'advantage' } as const;
const disadvantage = { target: 'check', stat: 'all', mode: 'disadvantage' } as const;
const system = {
  attributes: { force: { charBonus: 4, saveBonus: 7 } },
  rollModes: [advantage],
} as unknown as Parameters<typeof planCharacterRoll>[0];

describe('Режимы бросков', () => {
  it('учитывает цель и атрибут, одинаковые режимы дают преимущество', () => {
    expect(resolveRollMode([advantage, advantage], 'force', 'check')).toBe('adv');
    expect(resolveRollMode([advantage], 'will', 'check')).toBe('normal');
    expect(resolveRollMode([advantage], 'force', 'save')).toBe('normal');
    expect(resolveRollMode([advantage], 'natural', 'check')).toBe('normal');
  });

  it('взаимно отменяет преимущество и помеху, включая ручной выбор', () => {
    expect(resolveRollMode([advantage, disadvantage], 'force', 'check')).toBe('normal');
    expect(resolveRollMode([advantage, disadvantage, disadvantage], 'force', 'check')).toBe('dis');
    expect(resolveRollMode([advantage, advantage, disadvantage], 'force', 'check')).toBe('adv');
    expect(resolveRollMode([advantage, disadvantage, disadvantage], 'force', 'check', 'adv')).toBe(
      'normal',
    );
    expect(resolveRollMode([advantage], 'force', 'check', 'dis')).toBe('normal');
    expect(resolveRollMode([disadvantage], 'force', 'check', 'dis')).toBe('dis');
  });

  it('строит формулы проверки и спасброска с нужными бонусами', () => {
    expect(planCharacterRoll(system, 'force', 'check', 'normal', 20, 2)).toEqual({
      mode: 'adv',
      formula: '2d20kh1 + 6',
    });
    expect(planCharacterRoll(system, 'force', 'save', 'dis', 12, -8)).toEqual({
      mode: 'dis',
      formula: '2d12kl1 - 1',
    });
  });
});

describe('Сообщение броска в чате', () => {
  function setupChat(pool = false) {
    const evaluate = vi.fn().mockResolvedValue({
      total: 15,
      terms: pool ? [{ rolls: [{ total: 12 }, { total: 18 }] }] : [],
      render: async () => '<div class="dice-total">15</div>',
    });
    const RollMock = vi.fn(function (this: { evaluate: typeof evaluate }, _formula: string) {
      this.evaluate = evaluate;
    });
    const total = { textContent: '' };
    const wrapper = {
      innerHTML: '',
      querySelector: vi.fn().mockReturnValue(total),
    };
    const create = vi.fn().mockResolvedValue(undefined);
    const applyRollMode = vi.fn((data: Record<string, unknown>, mode: string) => {
      if (mode === 'blindroll') data.blind = true;
    });
    vi.stubGlobal('Roll', RollMock);
    vi.stubGlobal('document', { createElement: () => wrapper });
    vi.stubGlobal('game', { settings: { get: () => 'blindroll' } });
    vi.stubGlobal('ChatMessage', {
      getSpeaker: () => ({ actor: 'actor-1' }),
      applyRollMode,
      create,
    });
    return { RollMock, total, create, applyRollMode, evaluate };
  }

  it('отправляет бросок с режимом предмета и применяет видимость Foundry', async () => {
    const chat = setupChat();
    const actor = { system } as unknown as Parameters<typeof characterRoll>[0];
    await characterRoll(actor, false, 'force');
    expect(chat.RollMock).toHaveBeenCalledWith('2d20kh1 + 4');
    expect(chat.total.textContent).toBe('15');
    expect(chat.applyRollMode).toHaveBeenCalledWith(expect.any(Object), 'blindroll');
    expect(chat.create).toHaveBeenCalledWith(
      expect.objectContaining({
        speaker: { actor: 'actor-1' },
        flavor:
          localize('roll.flavorRoll', { attribute: t(STAT_NAME_KEYS.force) }) +
          t('roll.withAdvantage'),
        blind: true,
        rolls: [expect.any(Object)],
      }),
    );
  });

  it('передаёт пул и отображает результаты каждого броска', async () => {
    const chat = setupChat(true);
    const actor = {
      system: { ...system, rollModes: [disadvantage] },
    } as unknown as Parameters<typeof characterRoll>[0];
    await characterRoll(actor, false, 'force', 'normal', 20, 0, 2);
    expect(chat.RollMock).toHaveBeenCalledWith('{ 2d20kl1 + 4, 2d20kl1 + 4 }');
    expect(chat.total.textContent).toBe('12, 18');
    expect(chat.create).toHaveBeenCalledOnce();
    expect(chat.create).toHaveBeenCalledWith(
      expect.objectContaining({ flavor: 'Бросок Напор с помехой ×2' }),
    );
  });
});

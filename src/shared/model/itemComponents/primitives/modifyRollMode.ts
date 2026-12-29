import { z } from 'zod';
import { STAT_KEYS } from '../../constants/actorKeys';
import { definePrimitive } from '../definePrimitive';

const schema = z.strictObject({
  type: z.literal('modifyRollMode'),
  target: z.enum(['check', 'save']),
  stat: z.enum([...STAT_KEYS, 'all'] as const),
  mode: z.enum(['advantage', 'disadvantage']),
});

declare module '../definePrimitive' {
  interface RollModeConfigs {
    modifyRollMode: z.output<typeof schema>;
  }
}

export default definePrimitive('rollMode', 'modifyRollMode', schema, ({ target, stat, mode }) => ({
  target,
  stat,
  mode,
}));

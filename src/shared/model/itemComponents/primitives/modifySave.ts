import { z } from 'zod';
import { STAT_KEYS } from '../../constants/actorKeys';
import { definePrimitive } from '../definePrimitive';

const schema = z.strictObject({
  type: z.literal('modifySave'),
  stat: z.enum([...STAT_KEYS, 'all'] as const),
  amount: z.int(),
});

declare module '../definePrimitive' {
  interface PrimitiveConfigs {
    modifySave: z.output<typeof schema>;
  }
}

export default definePrimitive('stat', 'modifySave', schema, ({ stat, amount }) => ({
  stat,
  field: 'saveBonus',
  amount,
}));

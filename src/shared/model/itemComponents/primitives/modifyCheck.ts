import { z } from 'zod';
import { STAT_KEYS } from '../../constants/actorKeys';
import { definePrimitive } from '../definePrimitive';

const schema = z.strictObject({
  type: z.literal('modifyCheck'),
  stat: z.enum([...STAT_KEYS, 'all'] as const),
  amount: z.int(),
});

declare module '../definePrimitive' {
  interface PrimitiveConfigs {
    modifyCheck: z.output<typeof schema>;
  }
}

export default definePrimitive('stat', 'modifyCheck', schema, ({ stat, amount }) => ({
  stat,
  field: 'charBonus',
  amount,
}));

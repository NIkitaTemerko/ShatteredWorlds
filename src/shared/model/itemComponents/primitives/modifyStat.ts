import { z } from 'zod';
import { STAT_KEYS } from '../../constants/actorKeys';
import { definePrimitive } from '../definePrimitive';

const schema = z.strictObject({
  type: z.literal('modifyStat'),
  stat: z.enum(STAT_KEYS),
  amount: z.number(),
});

declare module '../definePrimitive' {
  interface PrimitiveConfigs {
    modifyStat: z.output<typeof schema>;
  }
}

export default definePrimitive('stat', 'modifyStat', schema, ({ stat, amount }) => ({
  stat,
  amount,
}));

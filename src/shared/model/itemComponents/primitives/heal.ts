import { z } from 'zod';
import { definePrimitive } from '../definePrimitive';

const schema = z.strictObject({
  type: z.literal('heal'),
  amount: z.int().positive(),
});

declare module '../definePrimitive' {
  interface InstantPrimitiveConfigs {
    heal: z.output<typeof schema>;
  }
}

export default definePrimitive('instant', 'heal', schema, ({ amount }) => ({ heal: amount }));

import { z } from 'zod';
import { t } from '../../../shared/i18n';
import type { ItemTemplate } from '../model/catalog';

export function generateSchemaPrompt(template: ItemTemplate): string {
  // The model writes input. Output schemas incorrectly require every defaulted field.
  const schema = z.toJSONSchema(template.schema, { io: 'input', reused: 'ref' });
  const { type } = template.example;

  return `# Shattered Worlds · ${t(template.label)} (${type} / ${template.id})

Создай предметы выбранного вида для Foundry VTT. Верни только непустой JSON-массив, без Markdown и комментариев.
- Для каждого предмета придумай уникальный baseId латиницей в kebab-case с префиксом ${type}-${template.id}-. Не копируй идентификатор примера.
- Укажи name по-русски и system.description из 2–4 предложений о предмете и его свойствах.
- Сохраняй все фиксированные значения const. Добавляй обязательные поля и те свойства, которые запрошены мастером. Не дублируй значения по умолчанию.
- Не добавляй img, количество в инвентаре и служебные поля Foundry. Не выдумывай механики вне схемы.
${template.hint ? '- ' + template.hint + '\n' : ''}
## JSON Schema
\`\`\`json
${JSON.stringify(schema, null, 2)}
\`\`\`

## Пример массива
\`\`\`json
${JSON.stringify([template.example], null, 2)}
\`\`\``;
}

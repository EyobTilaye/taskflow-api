import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openapiDocument } from '../src/docs/openapi';

const outputPath = resolve(process.cwd(), 'docs/openapi.json');
writeFileSync(outputPath, `${JSON.stringify(openapiDocument, null, 2)}\n`, 'utf8');
// eslint-disable-next-line no-console
console.log(`Wrote ${outputPath}`);

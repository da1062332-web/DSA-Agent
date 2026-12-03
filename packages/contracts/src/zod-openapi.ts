// Turns on the zod `.openapi()` method for every schema in this package. It must run before any schema is created: the helper (v9)
// adds the method when it is extended, so a schema created earlier does not get it. This module is the first import of index.ts, and
// the OpenAPI registry imports it too. Owner: Dev 1 (contracts). Added with the zod 4 upgrade (2026-12-02).
import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

extendZodWithOpenApi(z);

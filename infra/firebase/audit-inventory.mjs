import { readFile, readdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import console from 'node:console';
import { createHash } from 'node:crypto';
import ts from 'typescript';

const root = resolve(import.meta.dirname, '../..');
const output = resolve(root, 'docs/firebase');
const sha = execFileSync('git', ['rev-parse', 'HEAD'], {
  cwd: root,
  encoding: 'utf8',
}).trim();
const branch = execFileSync('git', ['branch', '--show-current'], {
  cwd: root,
  encoding: 'utf8',
}).trim();
if (branch !== 'feature/firebase-native-migration')
  throw new Error('MIGRATION_BRANCH_REQUIRED');
async function walk(dir) {
  const result = [];
  for (const entry of await readdir(resolve(root, dir), {
    withFileTypes: true,
  })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === 'generated' ||
      entry.name.startsWith('.next')
    )
      continue;
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) result.push(...(await walk(path)));
    else result.push(path);
  }
  return result.sort();
}
const schema = await readFile(
  resolve(root, 'packages/database/prisma/schema.prisma'),
  'utf8',
);
const models = [...schema.matchAll(/^model (\w+) \{\r?\n([\s\S]*?)^\}/gm)].map(
  ([, name, body]) => ({
    name,
    fields: body
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('@@')),
    constraints: body
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.startsWith('@@') || /@unique\b|@relation\b/.test(l)),
  }),
);
if (models.length !== 41)
  throw new Error(`MODEL_COUNT_CHANGED:${models.length}`);
const sqlFiles = (await walk('packages/database/prisma/migrations')).filter(
  (f) => f.endsWith('migration.sql'),
);
const migrations = await Promise.all(
  sqlFiles.map(async (file) => {
    const sql = await readFile(resolve(root, file), 'utf8');
    return {
      file,
      sha256: createHash('sha256').update(sql).digest('hex'),
      customConstraints: sql
        .split(/\r?\n/)
        .filter((l) =>
          /CHECK|EXCLUDE|CREATE UNIQUE INDEX|CREATE TRIGGER|CREATE FUNCTION|FOREIGN KEY/.test(
            l,
          ),
        ),
    };
  }),
);
const sources = await walk('apps/api/src');
const routes = [];
function decorators(node) {
  return ts.canHaveDecorators(node)
    ? (ts.getDecorators(node) ?? []).map((d) => d.expression)
    : [];
}
function calls(node, name) {
  return decorators(node).filter(
    (d) => ts.isCallExpression(d) && d.expression.getText() === name,
  );
}
for (const file of sources.filter((f) => f.endsWith('.controller.ts'))) {
  const raw = await readFile(resolve(root, file), 'utf8');
  const ast = ts.createSourceFile(file, raw, ts.ScriptTarget.Latest, true);
  for (const node of ast.statements.filter(ts.isClassDeclaration)) {
    const controller = calls(node, 'Controller')[0];
    if (!controller) throw new Error(`UNRESOLVED_CONTROLLER:${file}`);
    const arg = controller.arguments[0];
    let path = '',
      version = '';
    if (arg && ts.isStringLiteral(arg)) path = arg.text;
    else if (arg && ts.isObjectLiteralExpression(arg))
      for (const prop of arg.properties) {
        if (
          ts.isPropertyAssignment(prop) &&
          ts.isStringLiteral(prop.initializer)
        ) {
          if (prop.name.getText() === 'path') path = prop.initializer.text;
          if (prop.name.getText() === 'version')
            version = prop.initializer.text;
        }
      }
    for (const method of node.members.filter(ts.isMethodDeclaration)) {
      for (const verb of [
        'Get',
        'Post',
        'Put',
        'Patch',
        'Delete',
        'All',
        'Head',
        'Options',
        'Sse',
      ]) {
        const route = calls(method, verb)[0];
        if (!route) continue;
        const routeArg = route.arguments[0];
        if (routeArg && !ts.isStringLiteral(routeArg))
          throw new Error(`UNRESOLVED_ROUTE:${file}`);
        const suffix = routeArg?.text ?? '';
        const status =
          calls(method, 'HttpCode')[0]?.arguments[0]?.getText() ??
          (verb === 'Post' ? '201' : '200');
        const unprefixed = ['health', 'metrics', 'webhooks/whatsapp'].includes(
          path,
        );
        routes.push({
          verb: verb === 'Sse' ? 'GET (SSE)' : verb.toUpperCase(),
          path: [
            unprefixed ? '' : '/api',
            version ? `v${version}` : '',
            path,
            suffix,
          ]
            .filter(Boolean)
            .join('/')
            .replace(/\/+/g, '/')
            .replace(/^\/?/, '/'),
          file,
          line: ast.getLineAndCharacterOfPosition(method.getStart()).line + 1,
          handler: method.name.getText(),
          status,
          responseType:
            method.type?.getText() ?? 'inferred: inspect service serializer',
          classDecorators: decorators(node).map((d) => d.getText()),
          decorators: decorators(method).map((d) => d.getText()),
          parameters: method.parameters.map((p) => p.getText()),
          body: method.body?.getText(),
        });
      }
    }
  }
}
const contracts = [];
for (const file of (await walk('packages/contracts/src')).filter(
  (f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'),
)) {
  const raw = await readFile(resolve(root, file), 'utf8');
  contracts.push({
    file,
    source: raw,
    sha256: createHash('sha256').update(raw).digest('hex'),
  });
}
const dependencies = [];
const errors = [];
for (const file of sources.filter(
  (f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'),
)) {
  const raw = await readFile(resolve(root, file), 'utf8');
  if (file.endsWith('.errors.ts') || file.endsWith('exception.filter.ts'))
    errors.push({ file, source: raw });
  const matches = raw
    .split(/\r?\n/)
    .flatMap((line, i) =>
      /Prisma|database\.client|TransactionClient|\$queryRaw|\$executeRaw|bullmq|ioredis|setInterval|FOR UPDATE|FOR SHARE|pg_advisory/.test(
        line,
      )
        ? [{ line: i + 1, source: line.trim() }]
        : [],
    );
  if (matches.length) dependencies.push({ file, matches });
}
const tests = [
  ...(await walk('apps/api/test')),
  ...(await walk('apps/api/src')),
  ...(await walk('apps/admin/e2e')),
  ...(await walk('apps/admin/components')),
  ...(await walk('packages/database/test')),
].filter((f) => /spec\.ts$|spec\.tsx$/.test(f));
await writeFile(
  resolve(output, 'S00_SOURCE_INVENTORY.json'),
  JSON.stringify(
    { sourceSha: sha, branch, models, migrations, routes, dependencies, tests },
    null,
    2,
  ) + '\n',
);
await writeFile(
  resolve(output, 'S00_CONTRACT_SNAPSHOT.json'),
  JSON.stringify({ sourceSha: sha, contracts }, null, 2) + '\n',
);
await writeFile(
  resolve(output, 'S00_ERROR_CONTRACTS.json'),
  JSON.stringify({ sourceSha: sha, errors }, null, 2) + '\n',
);
const swagger = JSON.parse(
  await readFile(resolve(output, 'S00_OPENAPI_SNAPSHOT.json'), 'utf8'),
);
const httpMethods = [
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'head',
  'options',
];
const swaggerOps = Object.entries(swagger.paths).flatMap(([path, operations]) =>
  Object.keys(operations)
    .filter((method) => httpMethods.includes(method))
    .map((method) => `${method.toUpperCase()} ${path}`),
);
const sourceOps = routes.map(
  (r) =>
    `${r.verb.replace(' (SSE)', '')} ${r.path.replace(/:([A-Za-z0-9_]+)/g, '{$1}')}`,
);
const missing = sourceOps.filter(
  (operation) => !swaggerOps.includes(operation),
);
const extra = swaggerOps.filter((operation) => !sourceOps.includes(operation));
if (missing.length || extra.length)
  throw new Error(
    `API_ROUTE_PARITY_FAILED:${JSON.stringify({ missing, extra })}`,
  );
let md = `# Generated API route and model register\n\nSource: ${sha}. Run \`node infra/firebase/audit-inventory.mjs\` on the migration branch.\n\nGlobal prefix is /api; URI versioning supplies /v1. Method status uses Nest defaults unless HttpCode overrides. Streaming, cookie and response-handler exceptions must be reviewed with the retained method bodies in S00_SOURCE_INVENTORY.json. Return types marked inferred require service serializer + shared Zod snapshot; Swagger alone does not express every response. No Firebase API has replaced these contracts.\n\n## Routes (${routes.length})\n\n| Method | Path | Status | Response type | Source |\n|---|---|---|---|---|\n`;
for (const r of routes)
  md += `| ${r.verb} | \`${r.path}\` | ${r.status} | ${r.responseType.replaceAll('|', '\\|')} | ${r.file}:${r.line} |\n`;
md += '\n## Models and relationships\n\n';
for (const m of models)
  md += `### ${m.name}\n\n\`\`\`prisma\n${[...m.fields, ...m.constraints.filter((c) => c.startsWith('@@'))].join('\n')}\n\`\`\`\n\n`;
await writeFile(resolve(output, 'S00_API_MODEL_REGISTER.md'), md);
console.log(
  JSON.stringify({
    sourceSha: sha,
    models: models.length,
    migrations: migrations.length,
    routes: routes.length,
    dependentFiles: dependencies.length,
    testFiles: tests.length,
  }),
);

import { readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { fileURLToPath, pathToFileURL, URL } from 'node:url';
import { createHash } from 'node:crypto';
import console from 'node:console';
import process from 'node:process';
import ts from 'typescript';

export const routeKey = (method, path) =>
  `${method.toUpperCase()} ${path.replace(/:[^/]+|\{[^}]+\}/g, '{}')}`;
const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
async function controllers(directory) {
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) result.push(...(await controllers(path)));
    else if (entry.name.endsWith('.controller.ts')) result.push(path);
  }
  return result.sort();
}
const calls = (node, name) =>
  (ts.canHaveDecorators(node) ? (ts.getDecorators(node) ?? []) : [])
    .map((d) => d.expression)
    .filter((d) => ts.isCallExpression(d) && d.expression.getText() === name);

export async function currentSqlRoutes(repository = root) {
  const routes = [],
    hash = createHash('sha256');
  for (const file of await controllers(resolve(repository, 'apps/api/src'))) {
    const raw = await readFile(file, 'utf8'),
      source = relative(repository, file).replaceAll('\\', '/');
    hash.update(source).update(raw);
    const ast = ts.createSourceFile(file, raw, ts.ScriptTarget.Latest, true);
    for (const node of ast.statements.filter(ts.isClassDeclaration)) {
      const controller = calls(node, 'Controller')[0];
      if (!controller) throw new Error(`UNRESOLVED_CONTROLLER:${source}`);
      const arg = controller.arguments[0];
      let path = '',
        version = '';
      if (arg && ts.isStringLiteral(arg)) path = arg.text;
      else if (arg && ts.isObjectLiteralExpression(arg)) {
        for (const prop of arg.properties)
          if (ts.isPropertyAssignment(prop)) {
            const name = prop.name.getText();
            if (['path', 'version'].includes(name)) {
              if (
                name === 'version' &&
                ts.isArrayLiteralExpression(prop.initializer) &&
                prop.initializer.elements.length === 1 &&
                prop.initializer.elements[0].getText() === 'VERSION_NEUTRAL'
              )
                continue;
              if (!ts.isStringLiteral(prop.initializer))
                throw new Error(`UNRESOLVED_CONTROLLER_PATH:${source}`);
              if (name === 'path') path = prop.initializer.text;
              else version = prop.initializer.text;
            }
          }
      } else if (arg) throw new Error(`UNRESOLVED_CONTROLLER_PATH:${source}`);
      for (const method of node.members.filter(ts.isMethodDeclaration)) {
        for (const verb of [
          'Get',
          'Post',
          'Put',
          'Patch',
          'Delete',
          'Head',
          'Options',
          'Sse',
        ]) {
          const route = calls(method, verb)[0];
          if (!route) continue;
          const suffix = route.arguments[0];
          if (suffix && !ts.isStringLiteral(suffix))
            throw new Error(`UNRESOLVED_ROUTE:${source}`);
          const statusArg = calls(method, 'HttpCode')[0]?.arguments[0];
          if (statusArg && !ts.isNumericLiteral(statusArg))
            throw new Error(`UNRESOLVED_STATUS:${source}`);
          const fullPath =
            '/' +
            [
              !version ? '' : 'api',
              version ? 'v' + version : '',
              path,
              suffix?.text ?? '',
            ]
              .filter(Boolean)
              .join('/');
          routes.push({
            method: verb === 'Sse' ? 'GET' : verb.toUpperCase(),
            path: fullPath,
            status: statusArg?.text ?? (verb === 'Post' ? '201' : '200'),
            source,
            line: ast.getLineAndCharacterOfPosition(method.getStart()).line + 1,
          });
        }
      }
    }
  }
  return { routes, controllerHash: hash.digest('hex') };
}
export function compare(sql, native, acknowledgements) {
  const methods = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];
  const sqlMap = new Map(
    sql.map((row) => [routeKey(row.method, row.path), row]),
  );
  const nativeMap = new Map();
  for (const [path, item] of Object.entries(native.paths))
    for (const [method, operation] of Object.entries(item)) {
      if (!methods.includes(method)) continue;
      const key = routeKey(method, path);
      if (nativeMap.has(key)) throw new Error(`DUPLICATE_NATIVE_ROUTE:${key}`);
      nativeMap.set(key, {
        method: method.toUpperCase(),
        path,
        success: Object.keys(operation.responses).filter((code) =>
          /^2\d\d$/.test(code),
        ),
      });
    }
  if (sqlMap.size !== sql.length) throw new Error('DUPLICATE_SQL_ROUTE');
  const missing = [],
    differentStatuses = [],
    unreviewed = [],
    staleAcknowledgements = [];
  for (const [key, route] of sqlMap) {
    const match = nativeMap.get(key);
    if (!match) {
      missing.push({
        key,
        ...route,
        reason: acknowledgements.missing[key] ?? null,
      });
      if (!acknowledgements.missing[key]) unreviewed.push(key);
    } else if (!match.success.includes(route.status)) {
      const ack = acknowledgements.statusDifferences[key];
      const acknowledged =
        ack?.sql === route.status &&
        JSON.stringify(ack.native) === JSON.stringify(match.success);
      differentStatuses.push({
        key,
        ...route,
        native: match.success,
        reason: acknowledged ? ack.reason : null,
      });
      if (!acknowledged) unreviewed.push(key);
    }
  }
  for (const key of Object.keys(acknowledgements.missing))
    if (!missing.some((row) => row.key === key))
      staleAcknowledgements.push(key);
  for (const key of Object.keys(acknowledgements.statusDifferences))
    if (!differentStatuses.some((row) => row.key === key))
      staleAcknowledgements.push(key);
  return {
    surfaceEquivalent: missing.length === 0 && differentStatuses.length === 0,
    sqlOperations: sql.length,
    nativeOperations: nativeMap.size,
    sharedOperations: sql.length - missing.length,
    missing,
    differentStatuses,
    nativeOnly: [...nativeMap]
      .filter(([key]) => !sqlMap.has(key))
      .map(([key, row]) => ({ key, ...row })),
    unreviewed,
    staleAcknowledgements,
  };
}
export async function audit(repository = root) {
  const [sql, nativeRaw, accepted] = await Promise.all([
    currentSqlRoutes(repository),
    readFile(resolve(repository, 'docs/firebase/NATIVE_OPENAPI.json'), 'utf8'),
    readFile(
      resolve(repository, 'infra/firebase/api-parity-acknowledgements.json'),
      'utf8',
    ),
  ]);
  return {
    controllerHash: sql.controllerHash,
    nativeContractHash: createHash('sha256').update(nativeRaw).digest('hex'),
    ...compare(sql.routes, JSON.parse(nativeRaw), JSON.parse(accepted)),
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const result = await audit();
  if (process.argv.includes('--write')) {
    await writeFile(
      resolve(root, 'docs/firebase/CURRENT_API_PARITY.json'),
      JSON.stringify(result, null, 2) + '\n',
    );
    let md =
      '# Current PostgreSQL / Firebase API parity\n\nGenerated from current NestJS controllers and native OpenAPI by `node infra/firebase/api-parity.mjs --write`. This checks route presence and success codes; it does not prove domain, error, body or background-worker parity. Acknowledged omissions remain unfinished work. A successful check means no unreviewed drift; it does not mean both backends are equivalent.\n\n';
    md += `Retained operations: ${result.sqlOperations}; native: ${result.nativeOperations}; shared: ${result.sharedOperations}. Route and success-code equivalence: **${result.surfaceEquivalent ? 'yes' : 'no'}**.\n\n## Missing retained operations\n\n| Method | Route | Remaining work |\n| --- | --- | --- |\n`;
    for (const row of result.missing)
      md += `| ${row.method} | \`${row.path}\` | ${row.reason ?? 'UNREVIEWED'} |\n`;
    md +=
      '\n## Different success/processing contracts\n\n| Method | Route | SQL | Firebase | Reason |\n| --- | --- | --- | --- | --- |\n';
    for (const row of result.differentStatuses)
      md += `| ${row.method} | \`${row.path}\` | ${row.status} | ${row.native.join(', ')} | ${row.reason ?? 'UNREVIEWED'} |\n`;
    await writeFile(resolve(root, 'docs/firebase/CURRENT_API_PARITY.md'), md);
  }
  console.log(
    JSON.stringify({
      surfaceEquivalent: result.surfaceEquivalent,
      sql: result.sqlOperations,
      native: result.nativeOperations,
      shared: result.sharedOperations,
      missing: result.missing.length,
      statusDifferences: result.differentStatuses.length,
      unreviewed: result.unreviewed,
      staleAcknowledgements: result.staleAcknowledgements,
    }),
  );
  if (result.unreviewed.length || result.staleAcknowledgements.length)
    process.exitCode = 1;
}

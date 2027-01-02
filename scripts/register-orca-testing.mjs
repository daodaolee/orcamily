import mod from 'node:module';

const shimUrl = new URL('./orca-testing-shim.mjs', import.meta.url).href;

function resolveOrcaTesting(specifier, context, nextResolve) {
  if (specifier === 'orca/testing') {
    try {
      return nextResolve(specifier, context);
    } catch {
      return { shortCircuit: true, url: shimUrl };
    }
  }
  return nextResolve(specifier, context);
}

if (typeof mod.registerHooks === 'function') {
  mod.registerHooks({ resolve: resolveOrcaTesting });
} else {
  const asyncHookSource = [
    'export async function resolve(specifier, context, nextResolve) {',
    "  if (specifier === 'orca/testing') {",
    '    try { return await nextResolve(specifier, context); }',
    `    catch { return { shortCircuit: true, url: ${JSON.stringify(shimUrl)} }; }`,
    '  }',
    '  return nextResolve(specifier, context);',
    '}',
  ].join('\n');
  mod.register(`data:text/javascript,${encodeURIComponent(asyncHookSource)}`);
}
